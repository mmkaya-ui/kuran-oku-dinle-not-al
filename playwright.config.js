import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.PLAYWRIGHT_PORT || 4174);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
    testDir: './tests/e2e',
    timeout: 60000,
    expect: { timeout: 10000 },
    fullyParallel: true,
    workers: process.env.CI ? 2 : 5,
    retries: process.env.CI ? 1 : 0,
    reporter: [['list']],
    use: {
        baseURL: BASE_URL,
        serviceWorkers: 'block',
        trace: 'retain-on-failure'
    },
    webServer: {
        command: `npx vite preview --port ${PORT} --host 127.0.0.1 --strictPort`,
        url: BASE_URL,
        reuseExistingServer: false,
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
            // GitHub's machines have no graphics card: the three times finer iPhone picture takes them up to half a second
            timeout: 180000,
            expect: { timeout: 20000 },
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
