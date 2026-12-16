import React from 'react';
import ReactDOM from 'react-dom/client';
// HashRouter, not BrowserRouter - the Electron build loads this page via
// loadFile() (a file:// URL), where window.location.pathname is the
// filesystem path to index.html, not "/". BrowserRouter's path-based
// matching never matches any route in that case and silently renders
// nothing (no error - react-router just finds no matching Route), which
// is exactly the blank screen after owner setup/login. HashRouter's
// "#/..." fragment is independent of the page's own path, so it works
// identically under file:// (Electron) and http:// (the XAMPP/browser
// deployment this same build also serves).
import { HashRouter } from 'react-router-dom';
import Bootstrap from './Bootstrap.jsx';
import { LanguageProvider } from './context/LanguageContext.jsx';
import './styles/global.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <HashRouter>
      <LanguageProvider>
        <Bootstrap />
      </LanguageProvider>
    </HashRouter>
  </React.StrictMode>
);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  });
}
