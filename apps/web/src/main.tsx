import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { installClientTelemetry } from './services/clientTelemetry.js';
import { registerPwa } from './services/pwaRegister.js';

installClientTelemetry();
void registerPwa();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
