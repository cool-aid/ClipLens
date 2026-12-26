# ClipLens

[English](README.md) | 简体中文

**ClipLens** 是一款独立、注重隐私的 Chrome Manifest V3 扩展，可按需为网页图片、暂停的视频帧和屏幕区域叠加可选择的实况文本（Live Text）层。右键单击图片或视频并选择 **使用 ClipLens 选取文字**，或按下 `Alt+Shift+X`（macOS 上为 `Option+Shift+X`）/ 点击弹窗中的 **截取区域** 按钮，即可在 offscreen 文档中 100% 本地运行 OCR（优先 WebGPU，自动回退至 WASM），并在页面的 light DOM 中挂载透明、可选取的文字层。

由于文字层直接位于 light DOM 中（而非 Shadow Root 内），原生的拖动选中、标准复制快捷键（`Ctrl/Cmd+C`）以及其他基于文本选取的浏览器扩展均可与 ClipLens 无缝协作，无需任何额外适配。

## 演示

https://github.com/user-attachments/assets/18a0cdbb-f17c-45e5-967a-f1e8fc1601e4

## 安装

### Chrome 应用商店（推荐）

直接从 [Chrome 应用商店](https://chromewebstore.google.com/detail/cliplens/eainlaeccbdcdpnblbopmchflbmpmejh) 安装（支持 Google Chrome 和 Microsoft Edge）。

### GitHub Releases（手动安装）

如需开箱即用的构建包，请从 [GitHub Releases](https://github.com/cool-aid/ClipLens/releases) 下载最新稳定版本：

1. 从最新 Release 中下载 `ClipLens-v*.zip` 并解压。
2. 打开 `chrome://extensions`（Chrome）或 `edge://extensions`（Edge），并开启 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择解压后的文件夹（包含 `manifest.json` 的目录）。

## 功能特性

- **最小化权限**：仅使用 `activeTab`、`contextMenus`、`offscreen`、`scripting` 和 `storage`，无需 `<all_urls>` 主机权限。
- **支持图片、暂停视频与屏幕区域**：可通过右键菜单扫描 `<img>` 元素与暂停的 `<video>` 帧，也可使用 `Alt+Shift+X`（macOS 上为 `Option+Shift+X`）或弹窗中的 **截取区域** 按钮框选屏幕上的任意可见区域。
- **兼容 CORS 的图像获取**：对同源、允许 CORS、`blob:` 及 `data:` 图片以原始分辨率直接读取；当跨域限制阻止直接访问时，自动回退到 `chrome.tabs.captureVisibleTab`（按 DPR 和视口精准裁剪）。
- **100% 本地与离线 OCR**：通过 `onnxruntime-web/webgpu`（WebGPU 优先，自动回退至 WASM）运行本地打包的运行时二进制文件与 PP-OCRv5 移动端检测模型及多语言识别模型（支持英语/拉丁文、简体/繁体中文、日语）。还可在弹窗中按需下载可选的多文字语言包（**韩语**、**欧洲语言（拉丁）**、**西里尔文字**、**阿拉伯语**、**天城文（印地语）**、**泰语** 和 **希腊语**），下载后离线缓存并自动检测。
- **排版与几何感知**：支持 `object-fit`（`fill`、`contain`、`cover`、`none`、`scale-down`）、`object-position`、旋转文本框、竖排中日韩文本（`writing-mode: vertical-rl`）、RTL 文本解码（保留阿拉伯语中的内嵌 LTR 片段）、多栏阅读顺序，并通过 `ResizeObserver` 以及滚动/窗口缩放监听实现实时重同步。
- **极简界面**：每页同时仅保留一个活动叠加层，提供轻量的加载提示、**全选** 与浮动关闭（`×`）按钮，支持按 `Esc` 关闭（点击外部不会误关），并在工具栏弹窗中提供引擎状态、可滚动的可选语言包管理器以及界面语言选择器（支持 10 种语言）。

## 开发与构建

### 环境要求

- Node.js 20+ 与 npm
- 支持 Manifest V3 的 Google Chrome、Microsoft Edge 或其他基于 Chromium 的浏览器

### 1. 安装依赖

```bash
npm install
```

### 2. 准备 ONNX Runtime Web 二进制文件与 OCR 模型

运行时二进制文件（`public/ort/`）和 OCR 模型权重（`public/models/`）已加入 `.gitignore`，以保持仓库精简，同时确保生产构建 100% 自包含。

```bash
# 同时准备 ONNX Runtime Web 资源和 PP-OCRv5 模型
npm run prepare:assets
```

也可以分别执行每一步：

```bash
# 将 WebGPU (JSEP) + WASM 二进制文件从 node_modules/onnxruntime-web/dist 复制到 public/ort/
npm run prepare:ort

# 下载并校验 PP-OCRv5 移动端 ONNX 模型和词典到 public/models/
npm run prepare:models

# 强制重新下载所有 OCR 模型文件
node scripts/prepare-ocr-models.mjs --force
```

### 3. 构建并在 Chrome 中加载

```bash
npm run build
```

1. 在 Chrome 中打开 `chrome://extensions` 并开启 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，选择 `.output/chrome-mv3`。
3. 打开任意网页，右键单击图片或视频并选择 **使用 ClipLens 选取文字**，或按下 `Alt+Shift+X`（macOS 上为 `Option+Shift+X`）截取屏幕区域。

### 开发与测试

```bash
npm run dev        # 启动 WXT 开发服务器
npm run typecheck  # 运行 TypeScript 类型检查
npm run test       # 运行 Vitest 单元测试
```

## 内置运行时与模型资源

### ONNX Runtime Web (`public/ort/`)

由 `scripts/prepare-ort-assets.mjs` 从 `node_modules/onnxruntime-web/dist` 复制：

| 文件 | 用途 |
|------|------|
| `ort-wasm-simd-threaded.asyncify.mjs` | Asyncify JS 胶水代码 |
| `ort-wasm-simd-threaded.asyncify.wasm` | Asyncify WASM 运行时 |
| `ort-wasm-simd-threaded.jsep.mjs` | WebGPU (JSEP) JS 胶水代码 |
| `ort-wasm-simd-threaded.jsep.wasm` | WebGPU (JSEP) WASM 运行时 |
| `ort-wasm-simd-threaded.jspi.mjs` | JSPI JS 胶水代码 |
| `ort-wasm-simd-threaded.jspi.wasm` | JSPI WASM 运行时 |
| `ort-wasm-simd-threaded.mjs` | WASM 回退 JS 胶水代码 |
| `ort-wasm-simd-threaded.wasm` | WASM 回退运行时 |

### PP-OCRv5 移动端 ONNX 模型 (`public/models/`)

由 `scripts/prepare-ocr-models.mjs` 从官方 **RapidAI/RapidOCR `v3.10.0`** 的 **PaddlePaddle PP-OCRv5** ONNX 发布版本下载并进行 SHA-256 校验：

| 本地路径 | 上游模型 | 大小 | SHA-256 |
|----------|----------|------|---------|
| `public/models/det.onnx` | `ch_PP-OCRv5_det_mobile.onnx` ([ModelScope](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx)) | 4.60 MB | `4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae` |
| `public/models/rec.onnx` | `ch_PP-OCRv5_rec_mobile.onnx` ([ModelScope](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile.onnx)) | 15.86 MB | `5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5` |
| `public/models/dict.txt` | `ppocrv5_dict.txt` ([ModelScope](https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0/paddle/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile/ppocrv5_dict.txt)) | 72 KB（18,383 字符） | `d1979e9f794c464c0d2e0b70a7fe14dd978e9dc644c0e71f14158cdf8342af1b` |

**模型张量规格：**
- **检测模型（`det.onnx`）**：输入 `x`（`float32`，动态 `[batch, 3, H, W]`，按步长 32 缩放）→ 输出 `fetch_name_0`（`float32`，概率图）。
- **识别模型（`rec.onnx`）**：输入 `x`（`float32`，动态宽度 `[batch, 3, 48, W]`）→ 输出 `fetch_name_0`（`float32`，`[batch, timesteps, 18385]` CTC logits：索引 `0` = blank，索引 `1..18383` = `dict.txt` 行，索引 `18384` = 空格字符）。
- **文字覆盖范围**：`ch_PP-OCRv5_rec_mobile` 原生支持在单次推理中识别简体中文、繁体中文、英语/拉丁文和日语（汉字、平假名、片假名）。其他文字可在工具栏弹窗中作为按需语言包下载（通过 HTTPS 下载一次，离线存储于 IndexedDB，并在 OCR 时自动检测）。

### 可选按需语言包

在工具栏弹窗中管理，模型来源为 [`monkt/paddleocr-onnx`](https://huggingface.co/monkt/paddleocr-onnx)：

| 语言包 | 文字 / 语言 | 约计大小 | 说明 |
|--------|-------------|----------|------|
| 韩语 | 谚文（Hangul） | 12.8 MB | 自动检测 |
| 欧洲语言（拉丁） | 法、德、西、意、葡、波… | 7.5 MB | 扩展拉丁变音符号 |
| 西里尔文字 | 俄、乌、保、白俄 | 7.5 MB | 自动检测 |
| 阿拉伯语 | 阿、波斯、乌尔都 | 8.6 MB | RTL 解码，保留内嵌 LTR 片段 |
| 天城文（印地语） | 印地、马拉地、尼泊尔、梵文 | 8.6 MB | 自动检测 |
| 泰语 | 泰文 | 7.5 MB | 自动检测 |
| 希腊语 | 希腊文 | 7.4 MB | 自动检测 |

## 许可与致谢

- **ClipLens 源代码**：基于 [PolyForm Noncommercial License 1.0.0](LICENSE) 许可发布——个人与非商业用途免费；未经单独许可，不得用于商业用途。
- **PaddleOCR / PP-OCRv5 模型**：由 [PaddlePaddle 团队](https://github.com/PaddlePaddle/PaddleOCR) 开发，基于 **Apache License 2.0** 发布。
- **RapidOCR ONNX 转换模型**：由 [RapidAI/RapidOCR](https://github.com/RapidAI/RapidOCR) 转换并分发，基于 **Apache License 2.0** 发布。
- **ONNX Runtime Web**：由 Microsoft（[onnxruntime](https://github.com/microsoft/onnxruntime)）开发，基于 **MIT License** 发布。
