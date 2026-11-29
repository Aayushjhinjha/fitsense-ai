import React, { useState, useEffect } from 'react';
import MemberPortal from './MemberPortal';
import OwnerPortal from './OwnerPortal';
import AdminPortal from './AdminPortal';
import JoinPage from './JoinPage';

// One site, several portals, chosen by the part after "#":
//   #/            members      #/owner  gym owners      #/admin  platform admin      #/join/<gym-code>  visitors
function useHash() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const f = () => { setHash(window.location.hash); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return hash.replace(/^#\/?/, '');
}

function App() {
  const route = useHash();
  if (route === 'admin') return <AdminPortal />;
  if (route === 'owner') return <OwnerPortal />;
  if (route.startsWith('join/')) return <JoinPage code={decodeURIComponent(route.slice(5))} />;
  return <MemberPortal />;
}

export default App;
