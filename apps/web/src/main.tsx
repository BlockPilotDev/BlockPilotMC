/**
 * SPDX-License-Identifier: Apache-2.0
 * BlockPilot Minecraft Panel
 * 功能說明：此檔案負責前端介面或元件邏輯，互動行為與狀態來源需以註解說明。
 * 維護原則：新增畫面文字時必須同步加入繁中、簡中與英文翻譯。
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
