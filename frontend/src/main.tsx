import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initializeAuthState, initializeConnectionSettings } from './api';
import './styles.css';

void Promise.all([initializeConnectionSettings(), initializeAuthState()]).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode><App /></React.StrictMode>,
  );
});
