
import { useEffect, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { io } from 'socket.io-client';

type Bus = {
  id: number;
  code: string;
  registration_no: string;
  capacity?: number;
  status: string;
  latitude: number | null;
  longitude: number | null;
  location_updated_at: string | null;
  driver_name: string | null;
  route_name: string | null;
};

type User = {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'DRIVER' | 'STUDENT';
};

type Student = { id:number; name:string; email:string; phone:string|null; bus_code:string|null };
type CampusRoute = { id:number; name:string; description:string|null; stops:any[] };
type Breakdown = { id:number; description:string; status:string; created_at:string; bus_code:string; driver_name:string; route_name:string|null };
type Assignment = { id:number; bus_id:number; route_id:number|null; primary_driver_id:number; backup_driver_id:number|null; active_driver_id:number; bus_code:string; route_name:string|null; primary_driver_name:string; backup_driver_name:string|null; active_driver_name:string; status:string };

type Driver = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  is_verified?: boolean;
  is_available?: boolean;
};

const tileUrl = import.meta.env.VITE_TILE_URL || 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const tileAttribution = import.meta.env.VITE_TILE_ATTRIBUTION || '© OpenStreetMap contributors';

const icon = L.divIcon({
  className: 'bus-pin',
  html: '🚌',
  iconSize: [34, 34],
  iconAnchor: [17, 17]
});

const api = (
  path: string,
  token: string,
  options: RequestInit = {}
) =>
  fetch('/api' + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...options.headers
    }
  });

export default function App() {
  const [token, setToken] = useState(
    localStorage.getItem('nri-token') || ''
  );

  const [user, setUser] = useState<User | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [buses, setBuses] = useState<Bus[]>([]);
  const [adminBuses, setAdminBuses] = useState<Bus[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [routes, setRoutes] = useState<CampusRoute[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [breakdownReports, setBreakdownReports] = useState<Breakdown[]>([]);
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [routeName, setRouteName] = useState('');
  const [routeDescription, setRouteDescription] = useState('');
  const [routeStopsText, setRouteStopsText] = useState('[{"name":"Main Gate","latitude":16.44,"longitude":80.56}]');
  const [assignBusId, setAssignBusId] = useState('');
  const [assignRouteId, setAssignRouteId] = useState('');
  const [assignPrimary, setAssignPrimary] = useState('');
  const [assignBackup, setAssignBackup] = useState('');

  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  // Bus form
  const [busCode, setBusCode] = useState('');
  const [registrationNo, setRegistrationNo] = useState('');
  const [capacity, setCapacity] = useState('50');
  const [busStatus, setBusStatus] = useState('IDLE');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busSearch, setBusSearch] = useState('');

  // Driver form
  const [driverName, setDriverName] = useState('');
  const [driverEmail, setDriverEmail] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [driverPassword, setDriverPassword] = useState('');
  const [driverEditingId, setDriverEditingId] = useState<number | null>(null);
  const [driverSearch, setDriverSearch] = useState('');

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);

    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Login failed');

      localStorage.setItem('nri-token', d.token);
      setToken(d.token);
      setUser(d.user);
      setMessage('Welcome to CampusTrack');
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function load() {
    if (!token) return;

    try {
      const [me, b] = await Promise.all([
        api('/me', token),
        api('/buses', token)
      ]);

      if (!me.ok || !b.ok) {
        throw Error('Please sign in again');
      }

      const md = await me.json();
      const bd = await b.json();

      setUser(md.user);
      setBuses(bd.buses || []);

      if (md.user.role === 'ADMIN') {
        const [adminResponse, driverResponse, studentResponse, routeResponse, assignmentResponse, breakdownResponse] = await Promise.all([
          api('/admin/buses', token),
          api('/admin/drivers', token),
          api('/admin/students', token),
          api('/admin/routes', token),
          api('/admin/assignments', token),
          api('/admin/breakdown-reports', token)
        ]);

        if (adminResponse.ok) {
          const adminData = await adminResponse.json();
          setAdminBuses(adminData.buses || []);
        }

        if (studentResponse.ok) setStudents((await studentResponse.json()).students || []);
        if (routeResponse.ok) setRoutes((await routeResponse.json()).routes || []);
        if (assignmentResponse.ok) setAssignments((await assignmentResponse.json()).assignments || []);
        if (breakdownResponse.ok) setBreakdownReports((await breakdownResponse.json()).reports || []);

        if (driverResponse.ok) {
          const driverData = await driverResponse.json();
          setDrivers(driverData.drivers || []);
        } else {
          const errorData = await driverResponse.json().catch(() => ({}));
          setMessage(errorData.error || 'Unable to load drivers');
        }
      }

      if (md.user.role === 'DRIVER') {
        const rq = await api('/driver/replacement-requests', token);
        if (rq.ok) {
          setRequests((await rq.json()).requests || []);
        }
      }
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  useEffect(() => {
    load();
  }, [token]);

  useEffect(() => {
    if (!token) return;

    const s = io({ auth: { token } });

    s.on('bus:location', (loc: Partial<Bus>) => {
      setBuses(old =>
        old.map(b => b.id === loc.id ? { ...b, ...loc } : b)
      );
    });

    s.on('assignment:changed', load);

    return () => {
      s.disconnect();
    };
  }, [token]);

  async function importStudents(e: React.FormEvent) {
    e.preventDefault();
    if (!csvFile) { setMessage('Choose a CSV file first'); return; }
    try {
      setBusy(true);
      const csv = await csvFile.text();
      const r = await api('/admin/students/import-csv', token, {
        method: 'POST', body: JSON.stringify({ csv })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Student import failed');
      setMessage(d.message || 'Students imported');
      setCsvFile(null);
      await load();
    } catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  }

  async function createRoute(e: React.FormEvent) {
    e.preventDefault();
    try {
      const stops = JSON.parse(routeStopsText);
      if (!Array.isArray(stops)) throw Error('Stops must be a JSON array');
      const r = await api('/admin/routes', token, {
        method: 'POST',
        body: JSON.stringify({ name: routeName, description: routeDescription, stops })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to create route');
      setMessage('Route created');
      setRouteName(''); setRouteDescription('');
      await load();
    } catch (e) { setMessage((e as Error).message); }
  }

  async function saveAssignment(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api('/admin/assignments', token, {
        method: 'POST',
        body: JSON.stringify({
          busId: Number(assignBusId), routeId: assignRouteId ? Number(assignRouteId) : null,
          primaryDriverId: Number(assignPrimary), backupDriverId: assignBackup ? Number(assignBackup) : null
        })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to assign bus');
      setMessage('Bus and driver assignment saved');
      await load();
    } catch (e) { setMessage((e as Error).message); }
  }

  async function updateBreakdown(reportId: number, status: string) {
    try {
      const r = await api('/admin/breakdown-reports/' + reportId, token, {
        method: 'PATCH', body: JSON.stringify({ status })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to update report');
      setMessage('Breakdown report updated');
      await load();
    } catch (e) { setMessage((e as Error).message); }
  }

  async function assignStudent(studentId: number, busCode: string) {
    try {
      const r = await api('/admin/students/' + studentId + '/assign-bus', token, {
        method: 'POST', body: JSON.stringify({ busCode })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to update student bus');
      setMessage(d.message || 'Student assignment updated');
      await load();
    } catch (e) { setMessage((e as Error).message); }
  }

  async function action(path: string, body?: unknown) {
    try {
      const r = await api(path, token, {
        method: 'POST',
        body: JSON.stringify(body || {})
      });

      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Action failed');

      setMessage(d.message || 'Action completed');
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  function startGps() {
    if (!navigator.geolocation) {
      setMessage('GPS is not supported on this device');
      return;
    }

    setMessage('GPS sharing active while this page remains open.');

    navigator.geolocation.watchPosition(
      p => action('/driver/location', {
        latitude: p.coords.latitude,
        longitude: p.coords.longitude
      }),
      e => setMessage(e.message),
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000
      }
    );
  }

  // BUS MANAGEMENT

  function resetBusForm() {
    setBusCode('');
    setRegistrationNo('');
    setCapacity('50');
    setBusStatus('IDLE');
    setEditingId(null);
  }

  async function saveBus(e: React.FormEvent) {
    e.preventDefault();

    try {
      const body = {
        code: busCode.trim(),
        registrationNo: registrationNo.trim(),
        capacity: Number(capacity),
        status: busStatus
      };

      const path = editingId
        ? `/admin/buses/${editingId}`
        : '/admin/buses';

      const r = await api(path, token, {
        method: editingId ? 'PUT' : 'POST',
        body: JSON.stringify(body)
      });

      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to save bus');

      setMessage(editingId ? 'Bus updated successfully' : 'Bus added successfully');
      resetBusForm();
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  function editBus(bus: Bus) {
    setEditingId(bus.id);
    setBusCode(bus.code);
    setRegistrationNo(bus.registration_no);
    setCapacity(String(bus.capacity || 50));
    setBusStatus(bus.status);

    window.scrollTo({
      top: document.body.scrollHeight,
      behavior: 'smooth'
    });
  }

  async function deleteBus(bus: Bus) {
    if (!window.confirm(`Delete ${bus.code}? This cannot be undone.`)) return;

    try {
      const r = await api(`/admin/buses/${bus.id}`, token, {
        method: 'DELETE'
      });

      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to delete bus');

      setMessage('Bus deleted successfully');
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  // DRIVER MANAGEMENT

  function resetDriverForm() {
    setDriverName('');
    setDriverEmail('');
    setDriverPhone('');
    setDriverPassword('');
    setDriverEditingId(null);
  }

  async function saveDriver(e: React.FormEvent) {
    e.preventDefault();

    try {
      if (!driverEditingId && driverPassword.length < 8) {
        throw Error('Password must contain at least 8 characters');
      }

      if (driverEditingId && driverPassword && driverPassword.length < 8) {
        throw Error('New password must contain at least 8 characters');
      }

      const body: {
        name: string;
        email: string;
        phone: string;
        password?: string;
      } = {
        name: driverName.trim(),
        email: driverEmail.trim(),
        phone: driverPhone.trim()
      };

      if (driverPassword) {
        body.password = driverPassword;
      }

      const path = driverEditingId
        ? `/admin/drivers/${driverEditingId}`
        : '/admin/drivers';

      const r = await api(path, token, {
        method: driverEditingId ? 'PUT' : 'POST',
        body: JSON.stringify(body)
      });

      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to save driver');

      setMessage(
        driverEditingId
          ? 'Driver updated successfully'
          : 'Driver added successfully'
      );

      resetDriverForm();
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  function editDriver(driver: Driver) {
    setDriverEditingId(driver.id);
    setDriverName(driver.name);
    setDriverEmail(driver.email);
    setDriverPhone(driver.phone || '');
    setDriverPassword('');

    window.scrollTo({
      top: document.body.scrollHeight,
      behavior: 'smooth'
    });
  }

  async function verifyDriver(driver: Driver) {
    try {
      const r = await api(`/admin/drivers/${driver.id}/verification`, token, {
        method: 'PATCH', body: JSON.stringify({ isVerified: !driver.is_verified })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to update verification');
      setMessage(driver.is_verified ? 'Driver verification revoked' : 'Driver verified and authorized for replacement duty');
      await load();
    } catch (e) { setMessage((e as Error).message); }
  }

  async function toggleDriverAvailability(driver: Driver) {
    try {
      const r = await api(`/admin/drivers/${driver.id}/verification`, token, {
        method: 'PATCH', body: JSON.stringify({ isAvailable: !driver.is_available })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to update availability');
      setMessage(driver.is_available ? 'Driver marked unavailable' : 'Driver marked available');
      await load();
    } catch (e) { setMessage((e as Error).message); }
  }

  async function deleteDriver(driver: Driver) {
    if (!window.confirm(`Delete driver ${driver.name}?`)) return;

    try {
      const r = await api(`/admin/drivers/${driver.id}`, token, {
        method: 'DELETE'
      });

      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Unable to delete driver');

      setMessage('Driver deleted successfully');
      await load();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  const visible = buses.filter(
    b => b.latitude !== null && b.longitude !== null
  );

  const filteredAdminBuses = adminBuses.filter(bus => {
    const search = busSearch.toLowerCase();

    return (
      bus.code.toLowerCase().includes(search) ||
      (bus.registration_no || '').toLowerCase().includes(search)
    );
  });

  const filteredDrivers = drivers.filter(driver => {
    const search = driverSearch.toLowerCase();

    return (
      driver.name.toLowerCase().includes(search) ||
      driver.email.toLowerCase().includes(search) ||
      (driver.phone || '').toLowerCase().includes(search)
    );
  });

  if (!token || !user) {
    return (
      <main className="login">
        <section className="login-card">
          <div className="logo">🚌</div>
          <p className="eyebrow">NRI INSTITUTE OF TECHNOLOGY</p>
          <h1>CampusTrack</h1>
          <p className="muted">
            Live college bus tracking & transport operations
          </p>

          <form onSubmit={login}>
            <label>
              College email
              <input
                value={email}
                onChange={e => setEmail(e.target.value)}
                type="email"
                required
              />
            </label>

            <label>
              Password
              <input
                value={password}
                onChange={e => setPassword(e.target.value)}
                type="password"
                required
              />
            </label>

            <button disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {message && <p className="notice">{message}</p>}
        </section>
      </main>
    );
  }

  return (
    <main className="shell">
      <header>
        <div>
          <p className="eyebrow">NRI INSTITUTE OF TECHNOLOGY</p>
          <h1>CampusTrack</h1>
        </div>

        <div className="profile">
          <span>{user.name} · {user.role}</span>
          <button
            className="secondary"
            onClick={() => {
              localStorage.removeItem('nri-token');
              setToken('');
              setUser(null);
              setBuses([]);
              setAdminBuses([]);
              setDrivers([]);
            }}
          >
            Sign out
          </button>
        </div>
      </header>

      <section className="stats">
        <article>
          <span>Fleet capacity</span>
          <b>100 buses</b>
        </article>
        <article>
          <span>Visible buses</span>
          <b>{buses.length}</b>
        </article>
        <article>
          <span>Live GPS signals</span>
          <b>{visible.length}</b>
        </article>
        <article>
          <span>Account</span>
          <b>{user.role}</b>
        </article>
      </section>

      {message && <div className="notice">{message}</div>}

      <section className="content">
        <div className="map-panel">
          <div className="panel-head">
            <div>
              <h2>Live fleet map</h2>
              <p>Bus markers appear when a driver shares GPS.</p>
            </div>
            <span className="live"><i /> LIVE UPDATES</span>
          </div>

          <MapContainer
            center={[16.44, 80.56]}
            zoom={12}
            scrollWheelZoom
            className="map"
          >
            <TileLayer
              attribution={tileAttribution}
              url={tileUrl}
            />

            {visible.map(b => (
              <Marker
                key={b.id}
                position={[b.latitude!, b.longitude!]}
                icon={icon}
              >
                <Popup>
                  <b>{b.code}</b>
                  <br />
                  {b.driver_name || 'Driver not assigned'}
                  <br />
                  {b.route_name || 'Route not set'}
                  <br />
                  {b.location_updated_at
                    ? new Date(b.location_updated_at).toLocaleTimeString()
                    : ''}
                </Popup>
              </Marker>
            ))}
          </MapContainer>
        </div>

        <aside className="side">
          <h2>Quick actions</h2>

          {user.role === 'DRIVER' && (
            <>
              <button onClick={() => action('/driver/check-in')}>
                Confirm duty check-in
              </button>
              <button onClick={startGps}>Start live GPS sharing</button>
              <button
                className="secondary"
                onClick={() => action('/driver/report-absence')}
              >
                Report absence
              </button>

              {requests.length > 0 && (
                <>
                  <h3>Backup duty requests</h3>
                  {requests.map(r => (
                    <div className="bus-row" key={r.id}>
                      <span>
                        <b>{r.bus_code}</b>
                        <small>{r.route_name || 'Route to be confirmed'}</small>
                      </span>
                      <button
                        onClick={() =>
                          action(`/driver/replacement-requests/${r.id}/accept`)
                        }
                      >
                        Accept
                      </button>
                    </div>
                  ))}
                </>
              )}
            </>
          )}

          {user.role === 'ADMIN' && (
            <>
              <button
                onClick={() => action('/admin/assignments/1/report-absence')}
              >
                Demo: report BUS-001 absence
              </button>
              <p className="hint">
                Manage buses and drivers in the sections below.
              </p>
            </>
          )}

          {user.role === 'STUDENT' && (
            <p className="hint">
              You see buses assigned to your student account. Ask transport
              admin to assign your route and bus.
            </p>
          )}

          <h3>Fleet status</h3>
          <div className="bus-list">
            {buses.slice(0, 12).map(b => (
              <div className="bus-row" key={b.id}>
                <span>
                  🚌 <b>{b.code}</b>
                  <small>{b.driver_name || 'No active driver'}</small>
                </span>
                <em className={b.status === 'ON_ROUTE' ? 'moving' : ''}>
                  {b.status}
                </em>
              </div>
            ))}
          </div>
        </aside>
      </section>

      {/* BUS MANAGEMENT */}
      {user.role === 'ADMIN' && (
        <section
          style={{
            marginTop: 30,
            padding: 24,
            background: 'white',
            borderRadius: 14,
            boxShadow: '0 2px 12px rgba(0,0,0,0.06)'
          }}
        >
          <h2>🚌 Bus Management</h2>
          <p>Manage the college bus fleet.</p>

          <h3>{editingId ? 'Edit bus' : 'Add new bus'}</h3>

          <form
            onSubmit={saveBus}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))',
              gap: 12,
              marginBottom: 24
            }}
          >
            <label>
              Bus number
              <input
                value={busCode}
                onChange={e => setBusCode(e.target.value)}
                placeholder="BUS-101"
                required
              />
            </label>

            <label>
              Registration number
              <input
                value={registrationNo}
                onChange={e => setRegistrationNo(e.target.value)}
                placeholder="AP 16 AB 1234"
                required
              />
            </label>

            <label>
              Seating capacity
              <input
                type="number"
                min="1"
                max="100"
                value={capacity}
                onChange={e => setCapacity(e.target.value)}
                required
              />
            </label>

            <label>
              Bus status
              <select
                value={busStatus}
                onChange={e => setBusStatus(e.target.value)}
              >
                <option value="IDLE">Idle</option>
                <option value="ON_ROUTE">On route</option>
                <option value="OFFLINE">Offline</option>
              </select>
            </label>

            <div style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
              <button type="submit">
                {editingId ? 'Update bus' : 'Add bus'}
              </button>

              {editingId && (
                <button
                  type="button"
                  className="secondary"
                  onClick={resetBusForm}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <h3>All buses ({filteredAdminBuses.length})</h3>

          <input
            value={busSearch}
            onChange={e => setBusSearch(e.target.value)}
            placeholder="Search bus number or registration number"
            style={{ width: '100%', marginBottom: 16 }}
          />

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: 10 }}>Bus</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Registration</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Capacity</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Status</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredAdminBuses.map(bus => (
                  <tr key={bus.id}>
                    <td style={{ padding: 10 }}>{bus.code}</td>
                    <td style={{ padding: 10 }}>{bus.registration_no}</td>
                    <td style={{ padding: 10 }}>{bus.capacity ?? '—'}</td>
                    <td style={{ padding: 10 }}>{bus.status}</td>
                    <td style={{ padding: 10 }}>
                      <button onClick={() => editBus(bus)}>Edit</button>
                      {' '}
                      <button
                        className="secondary"
                        onClick={() => deleteBus(bus)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}

                {filteredAdminBuses.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ padding: 16 }}>
                      No buses found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* DRIVER MANAGEMENT */}
      {user.role === 'ADMIN' && (
        <section
          style={{
            marginTop: 30,
            padding: 24,
            background: 'white',
            borderRadius: 14,
            boxShadow: '0 2px 12px rgba(0,0,0,0.06)'
          }}
        >
          <h2>👨‍✈️ Driver Management</h2>
          <p>Add, edit, search and manage college bus drivers.</p>

          <h3>{driverEditingId ? 'Edit driver' : 'Add new driver'}</h3>

          <form
            onSubmit={saveDriver}
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))',
              gap: 12,
              marginBottom: 24
            }}
          >
            <label>
              Driver name
              <input
                value={driverName}
                onChange={e => setDriverName(e.target.value)}
                placeholder="Driver full name"
                required
              />
            </label>

            <label>
              Email address
              <input
                type="email"
                value={driverEmail}
                onChange={e => setDriverEmail(e.target.value)}
                placeholder="driver@nri.edu.in"
                required
              />
            </label>

            <label>
              Phone number
              <input
                value={driverPhone}
                onChange={e => setDriverPhone(e.target.value)}
                placeholder="Mobile number"
              />
            </label>

            <label>
              {driverEditingId ? 'New password (optional)' : 'Password'}
              <input
                type="password"
                value={driverPassword}
                onChange={e => setDriverPassword(e.target.value)}
                placeholder={
                  driverEditingId
                    ? 'Leave blank to keep current'
                    : 'Minimum 8 characters'
                }
                minLength={8}
                required={!driverEditingId}
              />
            </label>

            <div style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
              <button type="submit">
                {driverEditingId ? 'Update driver' : 'Add driver'}
              </button>

              {driverEditingId && (
                <button
                  type="button"
                  className="secondary"
                  onClick={resetDriverForm}
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <h3>All drivers ({filteredDrivers.length})</h3>

          <input
            value={driverSearch}
            onChange={e => setDriverSearch(e.target.value)}
            placeholder="Search by driver name, email or phone"
            style={{ width: '100%', marginBottom: 16 }}
          />

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', padding: 10 }}>Name</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Email</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Phone</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Verification</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Availability</th>
                  <th style={{ textAlign: 'left', padding: 10 }}>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredDrivers.map(driver => (
                  <tr key={driver.id}>
                    <td style={{ padding: 10 }}>{driver.name}</td>
                    <td style={{ padding: 10 }}>{driver.email}</td>
                    <td style={{ padding: 10 }}>{driver.phone || '—'}</td>
                    <td style={{ padding: 10 }}>
                      <span>{driver.is_verified ? 'Verified' : 'Not verified'}</span>
                      {' '}
                      <button className="secondary" onClick={() => verifyDriver(driver)}>
                        {driver.is_verified ? 'Revoke' : 'Verify'}
                      </button>
                    </td>
                    <td style={{ padding: 10 }}>
                      <span>{driver.is_available ? 'Available' : 'Unavailable'}</span>
                      {' '}
                      <button className="secondary" onClick={() => toggleDriverAvailability(driver)}>
                        {driver.is_available ? 'Set unavailable' : 'Set available'}
                      </button>
                    </td>
                    <td style={{ padding: 10 }}>
                      <button onClick={() => editDriver(driver)}>
                        Edit
                      </button>
                      {' '}
                      <button
                        className="secondary"
                        onClick={() => deleteDriver(driver)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}

                {filteredDrivers.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: 16 }}>
                      No drivers found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {user.role === 'ADMIN' && (
        <section style={{marginTop:30,padding:24,background:'white',borderRadius:14,boxShadow:'0 2px 12px rgba(0,0,0,0.06)'}}>
          <h2>🎓 Student Management</h2>
          <p>Import up to 1,000 students per CSV. Required columns: <b>name,email,password</b>; optional columns: phone,busCode. Export Excel sheets as CSV before importing.</p>
          <form onSubmit={importStudents} style={{display:'flex',gap:12,flexWrap:'wrap',alignItems:'center',margin:'16px 0'}}>
            <input type="file" accept=".csv,text/csv" onChange={e=>setCsvFile(e.target.files?.[0] || null)} />
            <button type="submit" disabled={busy || !csvFile}>{busy?'Importing…':'Import students CSV'}</button>
            {csvFile && <span className="hint">{csvFile.name}</span>}
          </form>
          <h3>Students ({students.length})</h3>
          <div style={{overflowX:'auto'}}>
            <table style={{width:'100%',borderCollapse:'collapse'}}>
              <thead><tr><th style={{textAlign:'left',padding:10}}>Student</th><th style={{textAlign:'left',padding:10}}>Email</th><th style={{textAlign:'left',padding:10}}>Phone</th><th style={{textAlign:'left',padding:10}}>Assigned bus</th></tr></thead>
              <tbody>
                {students.map(student=><tr key={student.id}>
                  <td style={{padding:10}}>{student.name}</td><td style={{padding:10}}>{student.email}</td><td style={{padding:10}}>{student.phone||'—'}</td>
                  <td style={{padding:10}}><select value={student.bus_code||''} onChange={e=>assignStudent(student.id,e.target.value)}><option value="">Unassigned</option>{adminBuses.map(bus=><option key={bus.id} value={bus.code}>{bus.code}</option>)}</select></td>
                </tr>)}
                {!students.length && <tr><td colSpan={4} style={{padding:16}}>No student records imported yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {user.role === 'ADMIN' && (
        <section style={{marginTop:30,padding:24,background:'white',borderRadius:14,boxShadow:'0 2px 12px rgba(0,0,0,0.06)'}}>
          <h2>🗺️ Route Management</h2>
          <form onSubmit={createRoute} style={{display:'grid',gap:10,marginTop:16}}>
            <label>Route name<input value={routeName} onChange={e=>setRouteName(e.target.value)} placeholder="Route 01 - North Campus" required /></label>
            <label>Description<input value={routeDescription} onChange={e=>setRouteDescription(e.target.value)} placeholder="Optional route description" /></label>
            <label>Stops (JSON array with name, latitude and longitude)<textarea rows={4} value={routeStopsText} onChange={e=>setRouteStopsText(e.target.value)} /></label>
            <button type="submit">Create route</button>
          </form>
          <h3 style={{marginTop:22}}>Saved routes ({routes.length})</h3>
          {routes.map(route=><div className="bus-row" key={route.id}><span><b>{route.name}</b><small>{route.description||'No description'} · {route.stops?.length||0} stops</small></span></div>)}
          {!routes.length && <p className="hint">No routes created yet.</p>}
        </section>
      )}

      {user.role === 'ADMIN' && (
        <section style={{marginTop:30,padding:24,background:'white',borderRadius:14,boxShadow:'0 2px 12px rgba(0,0,0,0.06)'}}>
          <h2>🧭 Daily Bus Assignments</h2>
          <form onSubmit={saveAssignment} style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))',gap:12,marginTop:16}}>
            <label>Bus<select value={assignBusId} onChange={e=>setAssignBusId(e.target.value)} required><option value="">Choose bus</option>{adminBuses.map(bus=><option key={bus.id} value={bus.id}>{bus.code}</option>)}</select></label>
            <label>Route<select value={assignRouteId} onChange={e=>setAssignRouteId(e.target.value)}><option value="">No route</option>{routes.map(route=><option key={route.id} value={route.id}>{route.name}</option>)}</select></label>
            <label>Primary driver<select value={assignPrimary} onChange={e=>setAssignPrimary(e.target.value)} required><option value="">Choose verified driver</option>{drivers.filter(driver=>driver.is_verified&&driver.is_available).map(driver=><option key={driver.id} value={driver.id}>{driver.name}</option>)}</select></label>
            <label>Backup driver<select value={assignBackup} onChange={e=>setAssignBackup(e.target.value)}><option value="">No backup</option>{drivers.filter(driver=>driver.is_verified&&driver.is_available&&String(driver.id)!==assignPrimary).map(driver=><option key={driver.id} value={driver.id}>{driver.name}</option>)}</select></label>
            <div style={{display:'flex',alignItems:'end'}}><button type="submit">Save bus assignment</button></div>
          </form>
          <h3 style={{marginTop:22}}>Today's assignments ({assignments.length})</h3>
          <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead><tr><th style={{textAlign:'left',padding:10}}>Bus</th><th style={{textAlign:'left',padding:10}}>Route</th><th style={{textAlign:'left',padding:10}}>Primary</th><th style={{textAlign:'left',padding:10}}>Backup</th><th style={{textAlign:'left',padding:10}}>Active driver</th><th style={{textAlign:'left',padding:10}}>Status</th></tr></thead>
            <tbody>{assignments.map(a=><tr key={a.id}><td style={{padding:10}}>{a.bus_code}</td><td style={{padding:10}}>{a.route_name||'—'}</td><td style={{padding:10}}>{a.primary_driver_name}</td><td style={{padding:10}}>{a.backup_driver_name||'—'}</td><td style={{padding:10}}>{a.active_driver_name}</td><td style={{padding:10}}>{a.status}</td></tr>)}
            {!assignments.length&&<tr><td colSpan={6} style={{padding:16}}>No assignments for today.</td></tr>}</tbody>
          </table></div>
        </section>
      )}

      {user.role === 'ADMIN' && (
        <section style={{marginTop:30,padding:24,background:'white',borderRadius:14,boxShadow:'0 2px 12px rgba(0,0,0,0.06)'}}>
          <h2>🛠️ Breakdown Reports</h2>
          <p>Review vehicle issues reported by drivers.</p>
          <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead><tr><th style={{textAlign:'left',padding:10}}>Bus</th><th style={{textAlign:'left',padding:10}}>Driver</th><th style={{textAlign:'left',padding:10}}>Issue</th><th style={{textAlign:'left',padding:10}}>Status</th><th style={{textAlign:'left',padding:10}}>Action</th></tr></thead>
            <tbody>{breakdownReports.map(report=><tr key={report.id}>
              <td style={{padding:10}}>{report.bus_code}</td><td style={{padding:10}}>{report.driver_name}</td><td style={{padding:10}}>{report.description}</td><td style={{padding:10}}>{report.status}</td>
              <td style={{padding:10}}>{report.status==='OPEN'?<button onClick={()=>updateBreakdown(report.id,'ACKNOWLEDGED')}>Acknowledge</button>:report.status==='ACKNOWLEDGED'?<button onClick={()=>updateBreakdown(report.id,'RESOLVED')}>Resolve</button>:'—'}</td>
            </tr>)}{!breakdownReports.length&&<tr><td colSpan={5} style={{padding:16}}>No breakdown reports.</td></tr>}</tbody>
          </table></div>
        </section>
      )}

      <footer>
        CampusTrack · NRI Institute of Technology · GPS updates are visible
        only to authorized users.
      </footer>
    </main>
  );
}
