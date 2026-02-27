# Browser Proxy Manager

快速切换和配置浏览器代理的 Chrome 扩展，支持手动代理和 API 自动轮换代理两种模式。

> **⚠️ 注意：本项目目前为半成品，部分功能尚未经过完整测试，可能存在未知问题。欢迎提交 Issue 反馈 Bug 或建议。**

## 功能特性

- **手动代理** — 手动输入代理服务器地址，支持 HTTP / HTTPS / SOCKS5 协议
- **API 自动代理** — 通过 API 接口自动获取代理 IP，到期自动轮换，无需手动操作
- **代理验证** — 应用代理前自动验证可用性，避免使用失效代理
- **定时轮换** — 支持 1 / 3 / 5 / 10 / 30 分钟可配置的自动换 IP 周期
- **失败重试** — 获取代理失败时自动重试（递增延迟），连续 5 次失败后暂停并提示
- **实时状态** — 弹窗实时显示当前代理 IP、运行状态和剩余倒计时
- **智能绕行** — 自动将 API 域名、localhost 等加入代理绕行列表，防止循环请求
- **状态持久化** — 设置和状态通过 Chrome Storage 保存，重启浏览器自动恢复

## 截图预览

<p align="center">
  <img src="https://upload-bbs.miyoushe.com/upload/2026/02/27/363490070/3d487eabb4eaf36a872039e98979bb49_2030722325682677239.jpeg" alt="手动代理模式" width="360">
  <img src="https://upload-bbs.miyoushe.com/upload/2026/02/27/363490070/8818ca8f548463e2dab8d19abc6659c3_1858078389479248811.jpeg" alt="API代理模式" width="360">
</p>

## 安装方法

### 从源码加载（开发者模式）

1. 下载或克隆本仓库到本地
   ```bash
   # GitHub
   git clone https://github.com/Assute/browser-proxy-manager.git

   # Gitee（国内镜像）
   git clone https://gitee.com/Assute/browser-proxy-manager.git
   ```
2. 打开 Chrome 浏览器，进入扩展管理页面：`chrome://extensions/`
3. 开启右上角的 **开发者模式**
4. 点击 **加载已解压的扩展程序**
5. 选择本项目文件夹即可

## 使用方法

### 手动代理模式

1. 点击浏览器工具栏中的扩展图标
2. 选择 **手动代理** 标签页
3. 开启开关，填写代理类型、地址、端口（可选填用户名和密码）
4. 点击 **保存手动设置**

### API 代理模式

1. 选择 **API代理** 标签页
2. 开启开关，填写代理 API 地址
3. 设置 IP 有效期和代理类型
4. 点击 **保存API设置**
5. 插件将自动调用 API 获取代理 IP，到期后自动轮换

> 两种模式互斥，开启一种会自动关闭另一种。

## API 响应格式支持

插件兼容多种 API 返回格式：

| 格式 | 示例 |
|------|------|
| 纯文本 | `123.45.67.89:8080` |
| JSON（proxy 字段） | `{"proxy": "123.45.67.89:8080"}` |
| JSON（ip 字段） | `{"ip": "123.45.67.89:8080"}` |
| JSON（带绕行列表） | `{"proxy": "123.45.67.89:8080", "bypass": ["api.example.com"]}` |

## 项目结构

```
├── manifest.json    # 扩展配置文件（Manifest V3）
├── background.js    # 后台 Service Worker（核心代理逻辑）
├── popup.html       # 弹窗页面
├── popup.js         # 弹窗交互逻辑
├── icon.png         # 扩展图标
├── README.md
└── LICENSE
```

## 权限说明

| 权限 | 用途 |
|------|------|
| `proxy` | 控制 Chrome 浏览器代理设置 |
| `storage` | 持久化保存配置和状态 |
| `tabs` | 获取标签页信息 |
| `alarms` | 定时触发代理轮换 |
| `*://*/*` | 允许代理所有网站的请求 |

## 技术栈

- Chrome Extension Manifest V3
- Chrome Proxy API / Storage API / Alarms API
- 原生 JavaScript（无第三方依赖）

## 开源协议

本项目基于 [CC BY-NC 4.0](LICENSE)（创意共享-署名-非商业性使用 4.0 国际）协议发布。

- 你可以自由查看、使用、修改和分享本项目代码
- **禁止用于商业用途**
- 使用时需注明原作者和出处
