// Static content served at GET /api/verification/textnow-guide.
export const TEXTNOW_GUIDE = {
    title: "Get a Free Phone Number",
    description: "Follow these steps to get a free US/Canada phone number from TextNow for WhatsApp verification.",
    steps: [
        {
            stepNumber: 1,
            title: "Download TextNow App",
            description: "Download the TextNow app from the App Store (iOS) or Google Play Store (Android), or visit textnow.com on your computer."
        },
        {
            stepNumber: 2,
            title: "Create an Account",
            description: "Sign up for a free TextNow account using your email address."
        },
        {
            stepNumber: 3,
            title: "Choose Your Number",
            description: "TextNow will automatically assign you a free phone number. You can also search for available numbers in your preferred area code."
        },
        {
            stepNumber: 4,
            title: "Verify Your Number",
            description: "TextNow may ask you to verify your account via email. Complete the verification process."
        },
        {
            stepNumber: 5,
            title: "Enter Number Below",
            description: "Once you have your TextNow number, enter it in the form below to track it for WhatsApp verification."
        },
        {
            stepNumber: 6,
            title: "Verify on WhatsApp",
            description: "Open WhatsApp, go to Settings > Account > Change Number, and enter your TextNow number. WhatsApp will send a verification code to your TextNow number."
        },
        {
            stepNumber: 7,
            title: "Complete Verification",
            description: "Check your TextNow messages for the verification code and enter it in WhatsApp. Your number will be successfully verified!"
        }
    ],
    downloadLinks: [
        {
            platform: "iOS",
            url: "https://apps.apple.com/us/app/textnow-text-calls-voicemail/id314905291"
        },
        {
            platform: "Android",
            url: "https://play.google.com/store/apps/details?id=com.textnow.android"
        },
        {
            platform: "Web",
            url: "https://www.textnow.com/"
        }
    ]
};
