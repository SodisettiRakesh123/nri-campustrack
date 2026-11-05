## Android client setup

Expo React Native Android app for NRI CampusTrack 2.0.

### Run locally

1. Install Node.js LTS and Android Studio.
2. Start the API and PostgreSQL database.
3. From this directory run:

```bash
npm install
npx expo install --fix
EXPO_PUBLIC_API_URL=http://10.0.2.2:4000 npx expo run:android
```

Use your computer's LAN IP on a physical Android phone. Set the production API URL to HTTPS before release.

### Driver GPS

Driver sign-in uses secure storage. After duty check-in, grant foreground and background location permissions. Android displays a foreground-service notification during GPS sharing. Location posts to `POST /api/driver/location`. Force-stop, battery policies and network loss can interrupt tracking.

### Build

```bash
npx eas build --platform android
```

A production EAS project, signing credentials, privacy policy, Play Console listing and institute approval are still required. Do not commit secrets or signing keys.

## Push notifications

The app requests Android notification permission and registers its Expo push token with the API after sign-in. Set `EXPO_PUBLIC_EAS_PROJECT_ID` in the EAS environment. Configure Android FCM credentials for the EAS project with `eas credentials`; the backend sends replacement-duty alerts through Expo Push Service. Test on a development or production build, not Expo Go.
