import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';

export const LOCATION_TASK = 'NRI-CAMPUS-TRACK-BACKGROUND-LOCATION';
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:4000';

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const payload = data as { locations?: Location.LocationObject[] };
  const token = await SecureStore.getItemAsync('campustrack_token');
  if (!token || !payload.locations?.length) return;

  const latest = payload.locations[payload.locations.length - 1];
  try {
    await fetch(`${API_URL}/api/driver/location`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        latitude: latest.coords.latitude,
        longitude: latest.coords.longitude,
        accuracy: latest.coords.accuracy,
        heading: latest.coords.heading,
        speed: latest.coords.speed,
        recordedAt: new Date(latest.timestamp).toISOString()
      })
    });
  } catch {
    // The OS may retry later; never crash the background task on network loss.
  }
});

export async function beginBackgroundTracking() {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) throw new Error('Location permission is required.');
  const background = await Location.requestBackgroundPermissionsAsync();
  if (!background.granted) throw new Error('Allow background location in Android settings to share bus location during duty.');

  const alreadyStarted = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  if (alreadyStarted) return;

  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: 10000,
    distanceInterval: 15,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'NRI CampusTrack is sharing bus location',
      notificationBody: 'Location sharing is active for your assigned trip.',
      killServiceOnDestroy: false
    }
  });
}

export async function endBackgroundTracking() {
  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
}
