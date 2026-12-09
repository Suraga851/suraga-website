use sqlx::{postgres::PgPoolOptions, PgPool};
use std::time::Duration;

use crate::error::AppError;
use crate::models::{PhoneNumber, PhoneNumberRow};

#[derive(Clone)]
pub struct Database {
    pool: PgPool,
}

impl Database {
    /// Connect to Postgres and ensure the schema exists.
    pub async fn new(database_url: &str) -> Result<Self, AppError> {
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .acquire_timeout(Duration::from_secs(8))
            .idle_timeout(Duration::from_secs(60))
            .connect(database_url)
            .await?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS phone_numbers (
                id          BIGSERIAL   PRIMARY KEY,
                phone       TEXT        NOT NULL UNIQUE,
                country     TEXT        NOT NULL,
                status      TEXT        NOT NULL DEFAULT 'pending',
                notes       TEXT,
                created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            "#,
        )
        .execute(&pool)
        .await?;

        tracing::info!("Database connected and schema verified");
        Ok(Self { pool })
    }

    /// Lightweight live connectivity probe for /health.
    pub async fn ping(&self) -> Result<(), AppError> {
        sqlx::query("SELECT 1").execute(&self.pool).await?;
        Ok(())
    }

    #[cfg(test)]
    pub fn connect_lazy_for_test() -> Self {
        let pool = PgPoolOptions::new()
            .acquire_timeout(Duration::from_millis(200))
            .connect_lazy("postgres://127.0.0.1:1/suraga_test")
            .expect("valid lazy postgres URL");
        Self { pool }
    }

    pub async fn register_number(
        &self,
        phone: &str,
        country: &str,
        notes: Option<&str>,
    ) -> Result<PhoneNumber, AppError> {
        let row: PhoneNumberRow = sqlx::query_as(
            r#"
            INSERT INTO phone_numbers (phone, country, status, notes, created_at, updated_at)
            VALUES ($1, $2, 'pending', $3, NOW(), NOW())
            RETURNING id, phone, country, status, notes, created_at, updated_at
            "#,
        )
        .bind(phone)
        .bind(country)
        .bind(notes)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| match &e {
            // Concurrent insert of the same number lost the race → 409, not 500.
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                AppError::Conflict("Phone number already registered".into())
            }
            _ => AppError::Database(e),
        })?;

        Ok(row.into())
    }

    pub async fn get_numbers_paginated(
        &self,
        limit: i64,
        offset: i64,
    ) -> Result<(Vec<PhoneNumber>, i64), AppError> {
        let total_fut = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM phone_numbers")
            .fetch_one(&self.pool);

        let rows_fut = sqlx::query_as::<_, PhoneNumberRow>(
            r#"
            SELECT id, phone, country, status, notes, created_at, updated_at
            FROM phone_numbers
            ORDER BY created_at DESC
            LIMIT $1 OFFSET $2
            "#,
        )
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool);

        let (total, rows) = tokio::try_join!(total_fut, rows_fut)?;

        Ok((rows.into_iter().map(Into::into).collect(), total))
    }

    pub async fn get_number(&self, id: i64) -> Result<Option<PhoneNumber>, AppError> {
        let row: Option<PhoneNumberRow> = sqlx::query_as(
            r#"
            SELECT id, phone, country, status, notes, created_at, updated_at
            FROM phone_numbers
            WHERE id = $1
            "#,
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;

        Ok(row.map(Into::into))
    }

    pub async fn mark_verified(&self, id: i64) -> Result<Option<PhoneNumber>, AppError> {
        let row: Option<PhoneNumberRow> = sqlx::query_as(
            r#"
            UPDATE phone_numbers
            SET status = 'verified', updated_at = NOW()
            WHERE id = $1
            RETURNING id, phone, country, status, notes, created_at, updated_at
            "#,
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;

        Ok(row.map(Into::into))
    }

    pub async fn delete_number(&self, id: i64) -> Result<bool, AppError> {
        let result = sqlx::query("DELETE FROM phone_numbers WHERE id = $1")
            .bind(id)
            .execute(&self.pool)
            .await?;

        Ok(result.rows_affected() > 0)
    }
}
