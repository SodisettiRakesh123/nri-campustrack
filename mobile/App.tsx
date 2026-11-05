import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { beginBackgroundTracking, endBackgroundTracking } from './src/locationTask';
import { io } from 'socket.io-client';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:4000';

type User = { id: number; name: string; email: string; role: 'ADMIN'|'DRIVER'|'STUDENT' };

export default function App() {
  const [token, setToken] = useState('');
  const [user, setUser] = useState<User|null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Sign in to CampusTrack');
  const [tracking, setTracking] = useState(false);
  const [studentBuses, setStudentBuses] = useState<any[]>([]);
  const [driverRequests, setDriverRequests] = useState<any[]>([]);
  const [breakdownDescription, setBreakdownDescription] = useState('');

  useEffect(() => {
    SecureStore.getItemAsync('campustrack_token').then(saved => {
      if (saved) { setToken(saved); loadUser(saved); }
    });
  }, []);

  useEffect(() => {
    if (!token || !user) return;
    let active = true;
    (async () => {
      const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
      if (!projectId) {
        console.warn('Set EXPO_PUBLIC_EAS_PROJECT_ID in the EAS build environment to enable push notifications.');
        return;
      }
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'CampusTrack alerts',
          importance: Notifications.AndroidImportance.HIGH
        });
      }
      let permission = await Notifications.getPermissionsAsync();
      if (permission.status !== 'granted') permission = await Notifications.requestPermissionsAsync();
      if (permission.status !== 'granted') return;
      const expoToken = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
      if (!active) return;
      const response = await fetch(API_URL + '/api/notifications/register-token', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: expoToken, platform: Platform.OS })
      });
      if (!response.ok) throw new Error('Push token registration failed');
    })().catch(error => console.warn('Push notification setup:', error));
    return () => { active = false; };
  }, [token, user]);

  useEffect(() => {
    if (!token || !user) return;
    const socket = io(API_URL, { auth: { token } });
    const refresh = async () => {
      try {
        if (user.role === 'STUDENT') {
          const response = await fetch(API_URL + '/api/student/overview', { headers: { Authorization: 'Bearer ' + token } });
          if (response.ok) setStudentBuses((await response.json()).buses || []);
        }
        if (user.role === 'DRIVER') {
          const response = await fetch(API_URL + '/api/driver/replacement-requests', { headers: { Authorization: 'Bearer ' + token } });
          if (response.ok) setDriverRequests((await response.json()).requests || []);
        }
      } catch { /* Refresh on the next real-time event or manual sign-in. */ }
    };
    socket.on('bus:location', refresh);
    socket.on('assignment:changed', refresh);
    socket.on('replacement:created', refresh);
    return () => { socket.disconnect(); };
  }, [token, user]);

  async function loadUser(value: string) {
    try {
      const response = await fetch(API_URL + '/api/me', { headers: { Authorization: 'Bearer ' + value } });
      if (!response.ok) throw new Error('Session expired');
      const data = await response.json();
      setUser(data.user);
      setToken(value);
      if (data.user.role === 'DRIVER') { const requests = await fetch(API_URL + '/api/driver/replacement-requests', { headers: { Authorization: 'Bearer ' + value } }); if (requests.ok) setDriverRequests((await requests.json()).requests || []); }
      if (data.user.role === 'STUDENT') { const overview = await fetch(API_URL + '/api/student/overview', { headers: { Authorization: 'Bearer ' + value } }); if (overview.ok) setStudentBuses((await overview.json()).buses || []); }
      setStatus('Connected to NRI CampusTrack');
    } catch { await signOut(); }
  }

  async function signIn() {
    setBusy(true);
    try {
      const response = await fetch(API_URL + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Sign in failed');
      await SecureStore.setItemAsync('campustrack_token', data.token);
      setToken(data.token); setUser(data.user); setStatus('Welcome, ' + data.user.name);
      if (data.user.role === 'DRIVER') { const requests = await fetch(API_URL + '/api/driver/replacement-requests', { headers: { Authorization: 'Bearer ' + data.token } }); if (requests.ok) setDriverRequests((await requests.json()).requests || []); }
      if (data.user.role === 'STUDENT') { const overview = await fetch(API_URL + '/api/student/overview', { headers: { Authorization: 'Bearer ' + data.token } }); if (overview.ok) setStudentBuses((await overview.json()).buses || []); }
    } catch (error) { Alert.alert('Sign in failed', (error as Error).message); }
    finally { setBusy(false); }
  }

  async function request(path: string, body?: unknown) {
    const response = await fetch(API_URL + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : '{}'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  async function checkIn() {
    try { await request('/api/driver/check-in'); setStatus('Duty check-in confirmed'); return true; }
    catch (error) { Alert.alert('Check-in', (error as Error).message); return false; }
  }

  async function startTracking() {
    try {
      if (!await checkIn()) throw new Error('Duty check-in is required before GPS sharing.');
      await beginBackgroundTracking();
      setTracking(true); setStatus('Live GPS sharing is active');
    } catch (error) { Alert.alert('GPS setup', (error as Error).message); }
  }

  async function acceptReplacement(id: number) {
    try { await request('/api/driver/replacement-requests/' + id + '/accept'); setDriverRequests(items => items.filter(item => item.id !== id)); setStatus('Replacement duty accepted. Your trip assignment has been updated.'); }
    catch (error) { Alert.alert('Replacement duty', (error as Error).message); }
  }

  async function startTrip() { try { await request('/api/driver/trip/start'); setStatus('Trip started. Bus GPS is active.'); } catch (error) { Alert.alert('Start trip', (error as Error).message); } }

  async function endTrip() { try { await request('/api/driver/trip/end'); await endBackgroundTracking(); setTracking(false); setStatus('Trip completed and GPS sharing stopped'); } catch (error) { Alert.alert('End trip', (error as Error).message); } }

  async function reportBreakdown() {
    try { await request('/api/driver/breakdown', { description: breakdownDescription }); setBreakdownDescription(''); setStatus('Breakdown report sent to transport admin'); }
    catch (error) { Alert.alert('Breakdown report', (error as Error).message); }
  }

  async function reportAbsence() {
    try { await request('/api/driver/report-absence'); setStatus('Absence reported to transport admin'); }
    catch (error) { Alert.alert('Report absence', (error as Error).message); }
  }

  async function signOut() {
    await endBackgroundTracking().catch(() => undefined);
    await SecureStore.deleteItemAsync('campustrack_token');
    setToken(''); setUser(null); setTracking(false); setStatus('Signed out');
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.brand}><Text style={styles.bus}>🚌</Text><Text style={styles.eyebrow}>NRI INSTITUTE OF TECHNOLOGY</Text><Text style={styles.title}>CampusTrack</Text><Text style={styles.subtitle}>College transport, connected.</Text></View>
        {!user ? <View style={styles.card}>
          <Text style={styles.heading}>Welcome back</Text>
          <Text style={styles.label}>College email</Text>
          <TextInput style={styles.input} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} placeholder="name@nri.edu.in" />
          <Text style={styles.label}>Password</Text>
          <TextInput style={styles.input} secureTextEntry value={password} onChangeText={setPassword} placeholder="Your password" />
          <TouchableOpacity style={styles.primary} onPress={signIn} disabled={busy}><Text style={styles.primaryText}>{busy ? 'Signing in…' : 'Sign in'}</Text></TouchableOpacity>
        </View> : <View style={styles.card}>
          <Text style={styles.eyebrow}>SIGNED IN AS {user.role}</Text><Text style={styles.heading}>Hello, {user.name}</Text><Text style={styles.subtitle}>{user.email}</Text>
          {user.role === 'DRIVER' ? <>
            <View style={styles.status}><View style={[styles.dot,{backgroundColor:tracking?'#16a36b':'#9aa8b7'}]}/><Text style={styles.statusText}>{status}</Text></View>
            <TouchableOpacity style={styles.primary} onPress={startTracking}><Text style={styles.primaryText}>{tracking?'GPS sharing active':'Check in & start GPS'}</Text></TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={startTrip}><Text style={styles.secondaryText}>Start trip</Text></TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={endTrip}><Text style={styles.secondaryText}>End trip & stop GPS</Text></TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={reportAbsence}><Text style={styles.secondaryText}>Report absence / request backup</Text></TouchableOpacity>
            <Text style={styles.label}>Report a bus breakdown</Text>
            <TextInput style={styles.input} value={breakdownDescription} onChangeText={setBreakdownDescription} placeholder="Describe the issue" multiline />
            <TouchableOpacity style={styles.secondary} onPress={reportBreakdown} disabled={breakdownDescription.trim().length < 5}><Text style={styles.secondaryText}>Send breakdown report</Text></TouchableOpacity>
            <Text style={styles.heading}>Backup duty requests</Text>
            {driverRequests.map(item => <View key={item.id} style={styles.status}><Text style={styles.statusText}>Bus {item.bus_code} · {item.route_name || 'Route'}</Text><TouchableOpacity style={styles.primary} onPress={() => acceptReplacement(item.id)}><Text style={styles.primaryText}>Accept replacement duty</Text></TouchableOpacity></View>)}
            {!driverRequests.length ? <Text style={styles.note}>No pending backup requests.</Text> : null}
            <Text style={styles.note}>GPS is shared only after duty check-in and location permission. A persistent Android notification indicates active tracking.</Text>
          </> : user.role === 'STUDENT' ? <View><Text style={styles.heading}>Your assigned bus</Text>{studentBuses.map(bus => <View key={bus.id} style={styles.status}><Text style={styles.heading}>{bus.code}</Text><Text style={styles.note}>Route: {bus.route_name || 'Not assigned'}</Text><Text style={styles.note}>Driver: {bus.driver_name || 'Not assigned'}</Text><Text style={styles.note}>Status: {bus.status}</Text><Text style={styles.note}>{bus.latitude != null ? 'Location: ' + Number(bus.latitude).toFixed(5) + ', ' + Number(bus.longitude).toFixed(5) : 'Bus location not available yet'}</Text><Text style={styles.note}>{bus.location_updated_at ? 'Updated: ' + new Date(bus.location_updated_at).toLocaleTimeString() : ''}</Text></View>)}{!studentBuses.length ? <Text style={styles.note}>No bus assignment is linked to your student account yet. Please contact the transport office.</Text> : null}</View> : <Text style={styles.note}>Use the CampusTrack web dashboard for fleet administration.</Text>}
          <TouchableOpacity style={styles.logout} onPress={signOut}><Text style={styles.secondaryText}>Sign out</Text></TouchableOpacity>
        </View>}
        <Text style={styles.footer}>{status}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:'#f2f6fb'},page:{flexGrow:1,justifyContent:'center',padding:22},brand:{alignItems:'center',marginBottom:28},bus:{fontSize:42},eyebrow:{fontSize:10,fontWeight:'800',letterSpacing:1.8,color:'#3477ad',marginTop:8},title:{fontSize:34,fontWeight:'800',color:'#102a43',marginTop:4},subtitle:{fontSize:13,color:'#738397',marginTop:5},card:{backgroundColor:'#fff',borderRadius:20,padding:22,borderWidth:1,borderColor:'#e1e9f1'},heading:{fontSize:21,fontWeight:'800',color:'#132d46',marginBottom:18},label:{fontSize:12,fontWeight:'700',color:'#43566b',marginBottom:6},input:{borderWidth:1,borderColor:'#dbe4ed',borderRadius:10,padding:13,marginBottom:15,color:'#172b4d'},primary:{backgroundColor:'#1769aa',borderRadius:10,padding:15,alignItems:'center',marginTop:5},primaryText:{color:'#fff',fontWeight:'800'},secondary:{backgroundColor:'#eaf2f9',borderRadius:10,padding:14,alignItems:'center',marginTop:10},secondaryText:{color:'#245274',fontWeight:'700'},status:{flexDirection:'row',alignItems:'center',gap:8,marginBottom:14},dot:{width:9,height:9,borderRadius:9},statusText:{fontSize:13,color:'#40566d'},note:{fontSize:12,color:'#748498',lineHeight:18,marginTop:16},logout:{alignItems:'center',padding:12,marginTop:15},footer:{textAlign:'center',fontSize:11,color:'#8593a3',marginTop:20}
});
