import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'LensText',
    version: '0.1.0',
    default_locale: 'en',
    description: '__MSG_extDescription__',
    permissions: ['activeTab', 'contextMenus', 'offscreen', 'scripting', 'storage'],
    commands: {
      'capture-region': {
        suggested_key: {
          default: 'Ctrl+Shift+S',
          mac: 'Command+Shift+S',
        },
        description: '__MSG_commandCaptureRegion__',
      },
    },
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
