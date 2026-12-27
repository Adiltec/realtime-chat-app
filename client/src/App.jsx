import { useEffect, useState } from 'react';
import { api } from './api.js';
import Chat from './Chat.jsx';

export default function App() {
  const [user, setUser] = useState(undefined);
  useEffect(() => {
    api('GET', '/me').then((data) => setUser(data.user), () => setUser(null));
  }, []);

  if (user === undefined) return <p className="center">Loading...</p>;
  if (user === null) return <Login onLogin={setUser} />;
  return <Chat user={user} onLoggedOut={() => setUser(null)} />;
}

function Login({ onLogin }) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    try {
      onLogin((await api('POST', creating ? '/register' : '/login', form)).user);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <form className="login" onSubmit={submit}>
      <h1>{creating ? 'Create account' : 'Log in to chat'}</h1>
      <label>Name<input name="name" autoComplete="username" required minLength={2} maxLength={30} autoFocus /></label>
      <label>Password<input name="password" type="password" autoComplete={creating ? 'new-password' : 'current-password'} required minLength={8} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button>{creating ? 'Create account' : 'Log in'}</button>
      <button type="button" className="link" onClick={() => { setCreating(!creating); setError(''); }}>
        {creating ? 'I already have an account' : 'Create a new account'}
      </button>
    </form>
  );
}
