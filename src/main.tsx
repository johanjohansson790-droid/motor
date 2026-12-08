import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/tokens.css';
import './styles/layout.css';
import './styles/components.css';

const Root: React.FC = () => {
  const [swReady, setSwReady] = useState(false);

  useEffect(() => {
    try {
      registerSW({
        immediate: true,
        onOfflineReady() {
          setSwReady(true);
        },
        onRegisteredSW() {
          setSwReady(true);
        },
      });
    } catch {
      // Dev mode or non-SW context
    }
  }, []);

  return (
    <ErrorBoundary>
      <App swReady={swReady} />
    </ErrorBoundary>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
