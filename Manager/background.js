const REFRESH_ALARM_NAME = 'refreshProxy'; // 定时获取新IP的 alarms 名称
let retryTimeoutId = null; // 失败后的短期重试定时器
let failCount = 0; // 连续失败计数器
let isFetchingProxy = false; // 标记是否正在获取代理，防止重复并发获取
const MAX_FAIL_COUNT = 5; // 最大连续失败次数

// 初始化设置
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.set({
    manualProxyEnabled: false,
    apiProxyEnabled: false,
    proxyType: "http",
    proxyHost: "",
    proxyPort: "",
    proxyUsername: "",
    proxyPassword: "",
    proxyApiUrl: "",
    proxyExpireTime: 300, // 默认5分钟
    apiProxyType: "http",
    currentProxy: "", // 当前使用的代理IP:端口
    proxyStatus: "未启用", // 代理状态
    remainingTime: 0, // 剩余有效时长（秒）
    proxyExpireAt: 0, // 剩余时长对应的绝对到期时间戳
    isStopped: false // 标记是否已主动停止
  });
});

// 监听设置变更，处理启停逻辑
chrome.storage.sync.onChanged.addListener((changes) => {
  // 避免因为每秒更新的 remainingTime 触发大量无意义的设置/获取
  const changedKeys = Object.keys(changes || {});
  const timeKeys = ['remainingTime', 'proxyExpireAt'];
  if (changedKeys.length && changedKeys.every((key) => timeKeys.includes(key))) {
    return; // 仅剩余时间/到期时间变更，不影响代理配置逻辑
  }

  // 当API代理从启用变为关闭时，强制停止所有行为
  if (changes.apiProxyEnabled && !changes.apiProxyEnabled.newValue) {
    stopAllProxies();
    return;
  }

  // 若重新启用API代理，重置状态并立即更新设置（只在显式启用时触发）
  if (changes.apiProxyEnabled && changes.apiProxyEnabled.newValue) {
    failCount = 0;
    chrome.storage.sync.set({ isStopped: false }, () => {
      updateProxyStatus("正常");
      updateProxySettings();
    });
    return;
  }

  // 若修改失效时间，重新计算剩余时长（只在显式修改expireTime时触发）
  if (changes.proxyExpireTime) {
    chrome.storage.sync.get(['apiProxyEnabled', 'isStopped'], (data) => {
      if (data.apiProxyEnabled && !data.isStopped) {
        updateExpiryTracking(changes.proxyExpireTime.newValue);
      }
    });
  }

  // 仅在其他关键设置变更时才重新应用代理设置（避免频繁触发）
  const significantKeys = ['manualProxyEnabled', 'proxyType', 'proxyHost', 'proxyPort', 'proxyUsername', 'proxyPassword', 'apiProxyEnabled', 'proxyApiUrl', 'proxyExpireTime', 'isStopped'];
  if (changedKeys.some(k => significantKeys.includes(k))) {
    updateProxySettings();
  }
});

// 监听来自popup的消息
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'fetchNewProxy') {
    // 手动触发时重置状态
    failCount = 0;
    chrome.storage.sync.set({ isStopped: false }, () => {
      updateProxyStatus("正常");
      fetchProxyFromApi();
    });
  }
});

// 强制停止所有代理相关行为（核心修复）
function stopAllProxies() {
  if (retryTimeoutId) {
    clearTimeout(retryTimeoutId);
    retryTimeoutId = null;
  }
  chrome.alarms.clear(REFRESH_ALARM_NAME);

  // 重置所有状态
  failCount = 0;
  updateProxyStatus("已停止", 0);
  chrome.storage.sync.set({
    currentProxy: "",
    remainingTime: 0,
    proxyExpireAt: 0,
    isStopped: true
  });

  // 恢复为系统代理模式
  chrome.proxy.settings.set({
    value: { mode: "system" },
    scope: "regular"
  }, () => {
    if (chrome.runtime.lastError) {
      console.error("恢复系统代理失败:", chrome.runtime.lastError);
    }
  });
}

// 更新代理状态和剩余时长
function updateProxyStatus(status, remainingTime) {
  const payload = { proxyStatus: status };
  if (typeof remainingTime === 'number') {
    payload.remainingTime = remainingTime;
  }
  chrome.storage.sync.set(payload);
}

// 记录剩余时长并触发报警
function updateExpiryTracking(totalSeconds) {
  const payload = { remainingTime: 0, proxyExpireAt: 0 };
  if (typeof totalSeconds === 'number' && totalSeconds > 0) {
    const expireAt = Date.now() + totalSeconds * 1000;
    payload.remainingTime = totalSeconds;
    payload.proxyExpireAt = expireAt;
    scheduleRefreshAlarm(totalSeconds);
  } else {
    chrome.alarms.clear(REFRESH_ALARM_NAME);
  }
  chrome.storage.sync.set(payload);
}

function scheduleRefreshAlarm(remainingSeconds) {
  chrome.alarms.clear(REFRESH_ALARM_NAME, () => {
    if (typeof remainingSeconds !== 'number' || remainingSeconds <= 0) {
      return;
    }
    const fireDelay = Math.max(remainingSeconds - 3, 0) * 1000;
    const when = Date.now() + fireDelay;
    chrome.alarms.create(REFRESH_ALARM_NAME, { when });
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === REFRESH_ALARM_NAME) {
    fetchProxyFromApi();
  }
});

function restoreRefreshAlarm() {
  chrome.storage.sync.get(['apiProxyEnabled', 'isStopped', 'proxyExpireAt'], (data) => {
    if (!data.apiProxyEnabled || data.isStopped) {
      chrome.alarms.clear(REFRESH_ALARM_NAME);
      return;
    }

    const expireAt = typeof data.proxyExpireAt === 'number' ? data.proxyExpireAt : 0;
    const secondsLeft = Math.floor((expireAt - Date.now()) / 1000);

    if (!expireAt || secondsLeft <= 3) {
      fetchProxyFromApi();
    } else {
      scheduleRefreshAlarm(secondsLeft);
    }
  });
}

chrome.runtime.onStartup.addListener(() => {
  restoreRefreshAlarm();
});

restoreRefreshAlarm();

// 更新代理设置主函数
function updateProxySettings() {
  chrome.storage.sync.get([
    'manualProxyEnabled', 'proxyType', 'proxyHost', 'proxyPort',
    'proxyUsername', 'proxyPassword', 'apiProxyEnabled', 'isStopped',
    'currentProxy', 'remainingTime', 'apiProxyType', 'proxyBypassList'
  ], (data) => {
    // 若已主动停止或者没有启用任何代理，设置为系统代理
    if (data.isStopped || (!data.manualProxyEnabled && !data.apiProxyEnabled)) {
      chrome.proxy.settings.set({
        value: { mode: "system" },
        scope: "regular"
      });
      return;
    }

    let config = { mode: 'system', rules: {} }; // 默认使用系统代理

    // 手动代理模式
    if (data.manualProxyEnabled && data.proxyHost && data.proxyPort) {
      config.mode = 'fixed_servers';
      config.rules = {
        singleProxy: {
          scheme: data.proxyType,
          host: data.proxyHost,
          port: parseInt(data.proxyPort)
        },
        bypassList: ["localhost", "127.0.0.1"]
      };
      updateProxyStatus(`手动代理已启用`, 0);
    }

    // 若使用 API 代理且已有 currentProxy，则应用该代理到 chrome.proxy.settings
    // 这样可以避免在 fetchProxyFromApi 写入 storage 后被 updateProxySettings 覆盖为 direct
    if (!data.manualProxyEnabled && data.apiProxyEnabled && data.currentProxy) {
      try {
        const parts = (data.currentProxy || '').split(':');
        const host = parts[0];
        const port = parseInt(parts[1]);
        if (host && port) {
          config.mode = 'fixed_servers';
          const storedBypass = Array.isArray(data.proxyBypassList) ? data.proxyBypassList : [];
          const bypassList = Array.from(new Set([...storedBypass, 'localhost', '127.0.0.1']));
          config.rules = {
            singleProxy: {
              scheme: data.apiProxyType || 'http',
              host: host,
              port: port
            },
            bypassList: bypassList
          };
          // 显式标记状态
          updateProxyStatus(`API代理已启用（当前IP: ${data.currentProxy}）`);
        }
      } catch (e) {
        console.error('应用 API 代理到 proxy.settings 时出错:', e);
      }
    }

    // API代理模式（启用且未暂停、未停止）
    if (data.apiProxyEnabled && failCount < MAX_FAIL_COUNT && !data.isStopped) {
      // 仅在需要时触发获取：
      // - 当前没有已设置的代理（首次启动）
      // - 且当前没有正在进行的获取
      if (!isFetchingProxy) {
        const hasCurrent = !!data.currentProxy;
        if (!hasCurrent) {
          // 无当前代理，立即尝试获取
          fetchProxyFromApi();
        }
      }
    }

    // 应用代理设置
    chrome.proxy.settings.set({ value: config, scope: "regular" }, () => {
      if (chrome.runtime.lastError) {
        console.error("代理设置错误:", chrome.runtime.lastError);
      }
    });
  });
}

  // 从API链接中提取域名
function extractDomainFromUrl(url) {
    try {
      const urlObj = new URL(url);
      return urlObj.hostname;
    } catch (e) {
      console.error('提取域名失败:', e);
      return null;
    }
  }

  // 从API获取代理（添加停止检查）
async function fetchProxyFromApi() {
  // 先检查是否已主动停止，若已停止则直接返回
  const { isStopped } = await new Promise(resolve =>
    chrome.storage.sync.get('isStopped', resolve)
  );
  if (isStopped) return;  // 若已达最大失败次数，暂停并返回
  if (failCount >= MAX_FAIL_COUNT) {
    updateProxyStatus(`已暂停（连续${MAX_FAIL_COUNT}次失败）`, 0);
    return;
  }

  // 防止并发多次调用
  if (isFetchingProxy) return;
  isFetchingProxy = true;

  chrome.storage.sync.get([
    'proxyApiUrl', 'proxyExpireTime', 'apiProxyType', 'proxyBypassList'
  ], async (data) => {
    try {
      if (!data.proxyApiUrl) {
        updateProxyStatus("API地址为空");
        return;
      }

      // 1. 调用API获取代理
      // 为避免使用当前已配置的代理去请求 API（某些 API 对来源 IP 有白名单限制），
      // 在请求 API 时临时将 browser proxy 设置为 direct，然后在请求完成后恢复原设置。
      const prevProxyDetails = await new Promise(resolve => chrome.proxy.settings.get({incognito: false}, resolve));
      // 临时设为直连
      await new Promise(resolve => chrome.proxy.settings.set({ value: { mode: 'direct' }, scope: 'regular' }, resolve));

      let response;
      try {
        response = await fetch(data.proxyApiUrl);
      } finally {
        // 无论请求成功与否，都尝试恢复之前的 proxy 设置（若有）
        try {
          if (prevProxyDetails && prevProxyDetails.value) {
            chrome.proxy.settings.set({ value: prevProxyDetails.value, scope: 'regular' }, () => {});
          }
        } catch (e) {
          console.warn('恢复先前 proxy 设置时出错:', e);
        }
      }

      if (!response || !response.ok) {
        const status = response ? response.status : 'no-response';
        throw new Error(`API请求失败，状态码: ${status}`);
      }

      // 2. 解析并清洗代理IP（支持纯文本 ip:port 或 JSON { "proxy":"ip:port", "bypass":["domain.com"] }）
      let raw = await response.text();
      raw = raw.trim();
      let proxyStr = raw;
      let bypassFromApi = [];

      // 首先尝试作为纯文本处理
      if (raw.match(/^[\d.]+:\d+$/)) {
        // 如果是纯IP:端口格式，直接使用
        proxyStr = raw;
      } else {
        // 否则尝试解析JSON
        try {
          const parsed = JSON.parse(raw);
          
          // 检查是否有错误信息
          if (parsed.code || parsed.msg) {
            if (!parsed.proxy && !parsed.ip && !parsed.host) {
              throw new Error(parsed.msg || JSON.stringify(parsed));
            }
          }
          
          // 提取代理地址（支持多种字段名）
          proxyStr = parsed.proxy || parsed.ip || parsed.host || '';
          if (typeof proxyStr !== 'string') {
            proxyStr = '';
          }
          
          // 提取bypass列表
          if (parsed.bypass) {
            if (Array.isArray(parsed.bypass)) {
              bypassFromApi = parsed.bypass;
            } else if (typeof parsed.bypass === 'string') {
              bypassFromApi = parsed.bypass.split(/[,;\s]+/).filter(Boolean);
            }
          }
        } catch (e) {
          // 如果JSON解析失败，尝试使用正则表达式提取IP:端口
          const ipPortMatch = raw.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}):\d+/);
          if (ipPortMatch) {
            proxyStr = ipPortMatch[0];
          } else {
            throw new Error('无法解析代理地址：' + e.message);
          }
        }
      }

      proxyStr = proxyStr.replace(/\r|\n/g, '').replace(/\s+/g, '');
      const [proxyHost, proxyPort] = proxyStr.split(':');
      
      if (!proxyHost || !proxyPort || isNaN(proxyPort)) {
        throw new Error(`格式错误: ${proxyStr}`);
      }

      // 3. 验证代理是否可用
      const isAlive = await verifyProxy(proxyHost, proxyPort, data.apiProxyType);
      if (!isAlive) {
        throw new Error("代理不可用");
      }

      // 提取API域名并添加到bypass列表
      const apiDomain = extractDomainFromUrl(data.proxyApiUrl);
      if (apiDomain) {
        bypassFromApi = [...(bypassFromApi || []), apiDomain];
      }

      // 若有 bypass 列表（包括API域名），保存到 storage
      if (bypassFromApi && bypassFromApi.length) {
        chrome.storage.sync.set({ proxyBypassList: bypassFromApi });
        data.proxyBypassList = bypassFromApi; // 更新本地引用
      }

      // 4. 验证通过，应用代理
      failCount = 0;
      if (retryTimeoutId) {
        clearTimeout(retryTimeoutId);
        retryTimeoutId = null;
      }
      const totalExpireTime = data.proxyExpireTime;
      chrome.storage.sync.set({
        currentProxy: proxyStr,
        proxyHost: proxyHost,
        proxyPort: proxyPort
      }, () => {
        // 构造 bypass 列表：优先使用 storage 中的 proxyBypassList（可能来自 API 或用户设置），并合并本地默认
        const storedBypass = Array.isArray(data.proxyBypassList) ? data.proxyBypassList : [];
        const bypassList = Array.from(new Set([...storedBypass, 'localhost', '127.0.0.1']));

        chrome.proxy.settings.set({
          value: {
            mode: 'fixed_servers',
            rules: {
              singleProxy: {
                scheme: data.apiProxyType,
                host: proxyHost,
                port: parseInt(proxyPort)
              },
              bypassList: bypassList
            }
          },
          scope: "regular"
        }, () => {
          if (chrome.runtime.lastError) {
            throw new Error(`应用失败: ${chrome.runtime.lastError.message}`);
          }
          // 记录新的到期时间，供界面与 alarms 使用
          updateProxyStatus("正常");
          updateExpiryTracking(totalExpireTime);
          console.log("代理启用成功:", proxyStr, "有效期:", totalExpireTime, "秒");

          // 立即读取并打印当前 proxy 设置，便于调试确认代理是否真正生效
          chrome.proxy.settings.get({incognito: false}, (details) => {
            console.log('当前 chrome.proxy.settings:', details);
          });

          if (typeof totalExpireTime !== 'number' || totalExpireTime <= 0) {
            // API 未返回有效可用时长，为避免长时间无刷新，立即再次拉取
            fetchProxyFromApi();
          }
        });
      });

    } catch (error) {
      // 失败处理
      failCount++;
      updateProxyStatus(`失败(${failCount}/${MAX_FAIL_COUNT}): ${error.message}`, 0);
      console.error(`代理获取失败(${failCount}次):`, error.message);

      // 未达最大次数则重试（间隔递增）
      if (failCount < MAX_FAIL_COUNT) {
        const retryDelay = 5000 * failCount; // 5s, 10s, 15s...
        if (retryTimeoutId) {
          clearTimeout(retryTimeoutId);
        }
        retryTimeoutId = setTimeout(() => {
          retryTimeoutId = null;
          fetchProxyFromApi();
        }, retryDelay);
      } else {
        updateProxyStatus(`已暂停（连续${MAX_FAIL_COUNT}次失败）`, 0);
      }
    } finally {
      // 无论成功或失败，清除获取标志（callback 异步完成后）
      isFetchingProxy = false;
    }
  });
}

// 验证代理是否可用
async function verifyProxy(host, port, type) {
  return new Promise((resolve) => {
    const testUrl = type === 'https' ? 'https://www.baidu.com' : 'http://www.baidu.com';
    const proxyConfig = {
      mode: 'fixed_servers',
      rules: {
        singleProxy: {
          scheme: type,
          host: host,
          port: parseInt(port)
        }
      }
    };

    // 应用临时代理进行测试
    chrome.proxy.settings.set({ value: proxyConfig, scope: "regular" }, () => {
      if (chrome.runtime.lastError) {
        resolve(false);
        return;
      }

      // 5秒超时控制
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      fetch(testUrl, { signal: controller.signal })
        .then(response => {
          clearTimeout(timeoutId);
          // 恢复系统代理设置
          chrome.proxy.settings.clear({ scope: "regular" });
          resolve(response.ok);
        })
        .catch(() => {
          clearTimeout(timeoutId);
          chrome.proxy.settings.clear({ scope: "regular" });
          resolve(false);
        });
    });
  });
}
