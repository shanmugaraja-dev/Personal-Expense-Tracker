import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ThemeProvider } from './lib/theme';
import { AppFeedbackProvider } from './components/AppFeedback';
import { initPwaInstallListener } from './lib/pwaInstall';
import { initPwaUpdater } from './lib/pwaUpdate';
import './index.css';

initPwaInstallListener();
initPwaUpdater();

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <AppFeedbackProvider>
      <App />
    </AppFeedbackProvider>
  </ThemeProvider>
);
