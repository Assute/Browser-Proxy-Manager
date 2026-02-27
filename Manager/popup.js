document.addEventListener('DOMContentLoaded', () => {
  // 标签切换逻辑
  const tabs = document.querySelectorAll('.tab');
  const panels = document.querySelectorAll('.form-panel');
  const apiStatusEl = document.getElementById('apiStatus');
  const proxyIpEl = document.getElementById('proxyIp');
  const remainingTimeEl = document.getElementById('remainingTime');
  let countdownTimer = null;
  let countdownTarget = 0;
  
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      // 移除所有激活状态
      tabs.forEach(t => t.classList.remove('active'));
      panels.forEach(p => p.classList.remove('active'));
      
      // 激活当前标签和面板
      tab.classList.add('active');
      const targetPanel = document.getElementById(`${tab.dataset.tab}-panel`);
      targetPanel.classList.add('active');
    });
  });

  // 加载保存的设置（含状态同步）
  loadSettings();

  // 监听手动代理开关
  document.getElementById('manualProxyEnabled').addEventListener('change', (e) => {
    const isEnabled = e.target.checked;
    chrome.storage.sync.set({
      manualProxyEnabled: isEnabled,
      apiProxyEnabled: false, // 关闭另一个代理
      proxyStatus: isEnabled ? '手动代理已启用' : '未启用',
      remainingTime: 0,
      isStopped: !isEnabled
    });
  });

  // 监听API代理开关
  document.getElementById('apiProxyEnabled').addEventListener('change', (e) => {
    const isEnabled = e.target.checked;
    chrome.storage.sync.set({
      apiProxyEnabled: isEnabled,
      manualProxyEnabled: false, // 关闭另一个代理
      isStopped: !isEnabled,
      proxyStatus: isEnabled ? '正常' : '已停止'
    });
    
    // 如果启用了API代理，立即触发一次获取
    if (isEnabled) {
      chrome.runtime.sendMessage({ type: 'fetchNewProxy' });
    }
  });

  // 保存手动代理设置（只保存配置）
  document.getElementById('saveManualBtn').addEventListener('click', () => {
    const settings = {
      proxyType: document.getElementById('proxyType').value,
      proxyHost: document.getElementById('proxyHost').value,
      proxyPort: document.getElementById('proxyPort').value,
      proxyUsername: document.getElementById('proxyUsername').value,
      proxyPassword: document.getElementById('proxyPassword').value
    };
    saveSettings(settings, 'saveManualBtn', '手动设置保存成功');
  });

  // 保存API代理设置（只保存配置）
  document.getElementById('saveApiBtn').addEventListener('click', () => {
    const settings = {
      proxyApiUrl: document.getElementById('proxyApiUrl').value,
      proxyExpireTime: parseInt(document.getElementById('proxyExpireTime').value),
      apiProxyType: document.getElementById('apiProxyType').value
    };
    saveSettings(settings, 'saveApiBtn', 'API设置保存成功');
  });

  // 加载所有设置到界面（含实时状态同步）
  function loadSettings() {
    chrome.storage.sync.get([
      'manualProxyEnabled', 'proxyType', 'proxyHost', 'proxyPort',
      'proxyUsername', 'proxyPassword', 'apiProxyEnabled',
      'proxyApiUrl', 'proxyExpireTime', 'apiProxyType', 'currentProxy',
      'proxyStatus', 'remainingTime', 'proxyExpireAt', 'isStopped'
    ], (data) => {
      // 填充手动代理设置
      document.getElementById('manualProxyEnabled').checked = data.manualProxyEnabled || false;
      document.getElementById('proxyType').value = data.proxyType || 'http';
      document.getElementById('proxyHost').value = data.proxyHost || '';
      document.getElementById('proxyPort').value = data.proxyPort || '';
      document.getElementById('proxyUsername').value = data.proxyUsername || '';
      document.getElementById('proxyPassword').value = data.proxyPassword || '';

      // 填充API代理设置
      document.getElementById('apiProxyEnabled').checked = data.apiProxyEnabled || false;
      document.getElementById('proxyApiUrl').value = data.proxyApiUrl || '';
      document.getElementById('proxyExpireTime').value = data.proxyExpireTime || 300;
      document.getElementById('apiProxyType').value = data.apiProxyType || 'http';

      // 初始化显示API代理状态、IP和剩余时长
      updateApiDisplay(data);

      // 如果启用了 API 代理，自动切换到 API 面板，确保再次点击时显示正确页面
      if (data.apiProxyEnabled) {
        activateTab('api');
      }

      // 实时监听存储变化，同步更新界面
      chrome.storage.onChanged.addListener((changes) => {
        // 只要相关字段变化，就重新获取最新数据并更新
        chrome.storage.sync.get([
          'currentProxy', 'proxyStatus', 'remainingTime', 'proxyExpireAt',
          'apiProxyEnabled', 'isStopped'
        ], (latestData) => {
          updateApiDisplay(latestData);
        });
      });
    });
  }

  // 激活指定的 tab（tabName 对应 dataset.tab 的值，如 'manual' 或 'api'）
  function activateTab(tabName) {
    const tabs = document.querySelectorAll('.tab');
    const panels = document.querySelectorAll('.form-panel');
    tabs.forEach(t => t.classList.remove('active'));
    panels.forEach(p => p.classList.remove('active'));

    const targetTab = Array.from(tabs).find(t => t.dataset.tab === tabName);
    const targetPanel = document.getElementById(`${tabName}-panel`);
    if (targetTab) targetTab.classList.add('active');
    if (targetPanel) targetPanel.classList.add('active');
  }

  // 更新API代理显示信息（状态、IP、剩余时长）
  function updateApiDisplay(data) {
    apiStatusEl.textContent = `当前状态：${data.proxyStatus || '未启用'}`;

    const isApiRunning = Boolean(
      data.apiProxyEnabled && !data.isStopped && data.currentProxy
    );

    if (isApiRunning) {
      proxyIpEl.textContent = `当前代理IP：${data.currentProxy}`;
      const expireAt = typeof data.proxyExpireAt === 'number' ? data.proxyExpireAt : 0;
      if (expireAt > Date.now()) {
        if (countdownTarget !== expireAt || !countdownTimer) {
          startCountdown(expireAt);
        }
      } else if (typeof data.remainingTime === 'number') {
        stopCountdown();
        remainingTimeEl.textContent = `剩余时长：${formatDuration(data.remainingTime)}`;
      } else {
        stopCountdown();
        remainingTimeEl.textContent = '剩余时长：加载中...';
      }
    } else {
      proxyIpEl.textContent = '';
      stopCountdown();
      remainingTimeEl.textContent = '';
    }
  }

  function formatDuration(totalSeconds) {
    const safeSeconds = Math.max(0, Math.floor(totalSeconds));
    const minutes = Math.floor(safeSeconds / 60).toString().padStart(2, '0');
    const seconds = (safeSeconds % 60).toString().padStart(2, '0');
    return `${minutes}:${seconds}`;
  }

  function stopCountdown() {
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    countdownTarget = 0;
  }

  function startCountdown(expireAt) {
    stopCountdown();
    countdownTarget = expireAt;

    const tick = () => {
      const msRemaining = expireAt - Date.now();
      if (msRemaining <= 0) {
        remainingTimeEl.textContent = '剩余时长：00:00';
        stopCountdown();
        return;
      }
      const secondsLeft = Math.floor(msRemaining / 1000);
      remainingTimeEl.textContent = `剩余时长：${formatDuration(secondsLeft)}`;
    };

    tick();
    countdownTimer = setInterval(tick, 1000);
  }

  // 保存设置到storage并显示反馈
  function saveSettings(settings, btnId, successText) {
    chrome.storage.sync.set(settings, () => {
      const btn = document.getElementById(btnId);
      const originalText = btn.textContent;
      btn.textContent = '保存中...';
      setTimeout(() => {
        btn.textContent = successText;
        setTimeout(() => {
          btn.textContent = originalText;
        }, 1500);
      }, 800);
    });
  }
});
