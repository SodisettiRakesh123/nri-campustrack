# NRI CampusTrack Android app

This Expo app is the Android client foundation for NRI Institute of Technology. It provides secure token storage, role-aware sign-in, driver check-in, absence reporting and background GPS sharing.

## Requirements

- Node.js LTS
- Android Studio / Android SDK
- An API deployment reachable by the Android device
- Expo development build (background location is not supported by Expo Go on Android)

## Run locally

```bash
cd mobile
npm install
npx expo install --fix
EXPO_PUBLIC_API_URL=http://10.0.2.2:4000 npx expo run:android
```

Use your computer's LAN IP instead of `10.0.2.2` on a physical Android device. Set `EXPO_PUBLIC_API_URL` to the deployed HTTPS API for production.

## Background GPS

The driver must sign in, check in for an assigned duty, grant foreground location permission, and then grant background location permission in Android settings. Android displays a foreground-service notification while tracking. Location is posted to `POST /api/driver/location`.

Background location has OS/vendor limits. If the user force-stops the app, Android may stop updates; do not represent this as guaranteed tracking. See [Expo Location documentation](https://docs.expo.dev/versions/latest/sdk/location/).

## Release checklist

- Replace the development API URL with the production HTTPS endpoint.
- Verify Play policy requirements and provide a prominent in-app explanation for background location.
- Build and test on the institute's supported Android devices.
- Configure production signing credentials in EAS; never commit signing keys or secrets.
