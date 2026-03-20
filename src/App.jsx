import SocialAgent from './SocialAgent'

// Shim window.storage using localStorage
if (!window.storage) {
  window.storage = {
    get: async (key) => {
      const val = localStorage.getItem(key);
      return val ? { value: val } : null;
    },
    set: async (key, value) => {
      localStorage.setItem(key, value);
    },
  };
}

function App() {
  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f5' }}>
      <SocialAgent />
    </div>
  )
}

export default App
