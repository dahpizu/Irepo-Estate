import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import Auth from './Auth.jsx';
import Workspace from './Workspace.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Auth>
      <Workspace />
    </Auth>
  </StrictMode>,
);
