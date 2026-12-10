import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './fonts.css';
import './styles.css';

/** Tells index.html's start-up check that the app has drawn (so it won't report a failed start). */
function Started() {
  useEffect(() => {
    (window as unknown as { __tomeStarted?: boolean }).__tomeStarted = true;
    document.getElementById('boot-problem')?.remove();
  }, []);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary name="the app" whole>
      <App />
    </ErrorBoundary>
    {/* Outside the boundary: its own error message counts as having drawn. */}
    <Started />
  </StrictMode>,
);
