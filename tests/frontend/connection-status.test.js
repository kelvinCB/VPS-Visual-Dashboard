/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const metrics = {
    cpu: { usage: 12.5 },
    memory: { usage: 40, used: '2 GB', total: '4 GB' },
    disk: { usage: 50, used: '20 GB', total: '40 GB' },
    network: { rxBytes: 1024, txBytes: 2048, monthBytes: 4096 }
};
const system = { distro: 'Ubuntu', release: '24.04', hostname: 'test-host', uptime: '1m', location: 'Test' };

describe('Connection status', () => {
    let serverUp;

    beforeEach(() => {
        vi.resetModules();
        vi.useFakeTimers();
        const html = readFileSync(resolve(__dirname, '../../public/index.html'), 'utf-8');
        document.body.innerHTML = html;
        HTMLCanvasElement.prototype.getContext = () => new Proxy({}, {
            get: (_, key) => (key === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {})
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        global.fetch = vi.fn(async (url) => {
            if (!serverUp) return { ok: false, status: 502 };
            return { ok: true, json: async () => (String(url).includes('/api/system') ? system : metrics) };
        });
    });

    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    async function start() {
        await import('../../public/app.js');
        document.dispatchEvent(new Event('DOMContentLoaded'));
        await vi.advanceTimersByTimeAsync(50);
    }

    const badge = () => document.getElementById('status-badge');
    const text = (id) => document.getElementById(id).textContent;
    const badgeText = () => badge().querySelector('.status-text').textContent;

    it('does not claim to be running before the server answers', () => {
        expect(badgeText()).toBe('Connecting...');
    });

    it('shows "No connection" when the server fails', async () => {
        serverUp = false;
        await start();

        expect(badgeText()).toBe('No connection');
        expect(badge().classList.contains('is-offline')).toBe(true);
    });

    it('recovers, including system info, on the next refresh', async () => {
        serverUp = false;
        await start();

        serverUp = true;
        await vi.advanceTimersByTimeAsync(20000);

        expect(badgeText()).toBe('Running');
        expect(badge().classList.contains('is-offline')).toBe(false);
        expect(text('hostname')).toBe('test-host');
    });

    it('does not poll while the app is in the background', async () => {
        serverUp = true;
        await start();
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        global.fetch.mockClear();

        await vi.advanceTimersByTimeAsync(60000);
        expect(global.fetch).not.toHaveBeenCalled();

        visibility.mockReturnValue('visible');
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(50);
        expect(global.fetch).toHaveBeenCalled();
    });

    it('switches to "No connection" if the server drops later', async () => {
        serverUp = true;
        await start();
        expect(badgeText()).toBe('Running');

        serverUp = false;
        await vi.advanceTimersByTimeAsync(20000);

        expect(badgeText()).toBe('No connection');
    });
});
