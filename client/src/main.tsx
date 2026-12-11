import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { reconcile as reconcileConfig } from './config/core';
// 首屏配置投影：把 localStorage 偏好写入 data-*，避免 CSS 默认态闪烁
reconcileConfig();
import './styles/global.css';
import './styles/grid.css';
import './components/stats/stats.css';
// 配置投影层必须最后加载：与 variables.css 同特异性时靠后者胜出覆盖 --palette-*
import './styles/config-overrides.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
