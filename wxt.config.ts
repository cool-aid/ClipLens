import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'LensText',
    version: '0.1.0',
    description:
      'On-demand Live Text overlay for webpage images using fully on-device WebGPU/WASM OCR.',
    permissions: ['activeTab', 'contextMenus', 'offscreen', 'scripting'],
    optional_host_permissions: [
      'https://huggingface.co/*',
      'https://*.huggingface.co/*',
      'https://*.hf.co/*',
    ],
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
});
