import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initializeConnectionSettings } from './api';
import './styles.css';

void initializeConnectionSettings().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode><App /></React.StrictMode>,
  );
});
