# Atarashi Driver - App access, content rating, target audience

## App access (Play Console > App content > App access)
All functionality is behind sign-in. Choose "All or some functionality is restricted" and give reviewers:
- A test mobile number and OTP that work without a real SMS (the MSG91 widget's test number; set it up in MSG91, do not put it in the repo).
- That number's account MUST be an APPROVED driver (admin console /admin > Driver verification), otherwise the reviewer stops at the document upload screen.
- Instructions to paste:
  "Sign in with the number and code below. The account is an approved driver. Tap the switch on Home to go online (a location disclosure appears first). Trips, Earnings and Account tabs are at the bottom."

## Content rating (IARC questionnaire)
Category: "All other app types". Answer No to violence, sexual content, profanity, drugs, alcohol, tobacco, gambling and user-generated content.
Interactive elements to declare: "Shares location" = YES (the customer of an accepted job sees the driver's live location). "Users interact" = YES (driver phones the sender/receiver from the app). "Digital purchases" = NO.
Expected rating: 3+/Everyone, with "Shares location" interactive element.

## Target audience
18 and over only (drivers need a driving licence). Not designed for children. No ads.

## Other declarations
- Ads: No ads.
- Government app: No.
- Financial features: None (no loans, payments in app for drivers).
- Health: No.
- News: No.
- Foreground service (Android 14+ "FGS" declaration): type = location. Use: "Shares the online driver's location for job matching and live delivery tracking while the driver is online; started by the driver going online, stopped on going offline." Same demo video as background location.
