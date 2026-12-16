import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
    testDir: './tests/e2e',
    timeout: 60000,
    expect: { timeout: 10000 },
    fullyParallel: true,
    workers: process.env.CI ? 2 : 5,
    retries: process.env.CI ? 1 : 0,
    reporter: [['list']],
    use: {
        baseURL: 'http://127.0.0.1:4173',
        serviceWorkers: 'block',
        trace: 'retain-on-failure'
    },
    webServer: {
        command: 'npx vite preview --port 4173 --host 127.0.0.1 --strictPort',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: !process.env.CI,
        timeout: 30000
    },
    projects: [
        {
            name: 'windows-desktop',
            use: {
                ...devices['Desktop Chrome'],
                viewport: { width: 1280, height: 800 }
            }
        },
        {
            name: 'android-pixel10',
            use: {
                ...devices['Pixel 10 Pro']
            }
        },
        {
            name: 'android-galaxy',
            use: {
                ...devices['Galaxy S24']
            }
        },
        {
            name: 'ios-iphone17',
            use: {
                ...devices['iPhone 17 Pro']
            }
        },
        {
            name: 'ios-se',
            use: {
                ...devices['iPhone SE (3rd gen)']
            }
        }
    ]
});
