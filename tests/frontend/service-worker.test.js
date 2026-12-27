import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import vm from 'vm';

const source = readFileSync(resolve(__dirname, '../../public/sw.js'), 'utf-8');
const ORIGIN = 'https://dashboard.test';

describe('Service Worker caching', () => {
    let listeners;
    let cached;
    let fetchMock;
    let put;

    beforeEach(() => {
        listeners = {};
        cached = undefined;
        fetchMock = vi.fn();
        put = vi.fn(async () => {});
        vm.runInNewContext(source, {
            URL,
            Promise,
            setTimeout: (...args) => setTimeout(...args),
            clearTimeout: (...args) => clearTimeout(...args),
            fetch: fetchMock,
            caches: { match: async () => cached, open: async () => ({ put }) },
            self: {
                location: { origin: ORIGIN },
                addEventListener: (type, handler) => { listeners[type] = handler; }
            }
        });
    });

    afterEach(() => vi.useRealTimers());

    function request(path) {
        let response;
        listeners.fetch({
            request: { method: 'GET', url: ORIGIN + path },
            respondWith: (value) => { response = value; },
            waitUntil: () => {}
        });
        return response;
    }

    const reply = (status, name) => ({ ok: status < 400, status, name, clone() { return this; } });

    it('prefers the network over an older cached copy', async () => {
        cached = reply(200, 'old');
        fetchMock.mockResolvedValue(reply(200, 'new'));

        expect((await request('/app.js')).name).toBe('new');
        await vi.waitFor(() => expect(put).toHaveBeenCalled());
    });

    it('uses the cache when the server returns 502, without storing the error', async () => {
        cached = reply(200, 'old');
        fetchMock.mockResolvedValue(reply(502, 'bad-gateway'));

        expect((await request('/')).name).toBe('old');
        expect(put).not.toHaveBeenCalled();
    });

    it('uses the cache when the network fails', async () => {
        cached = reply(200, 'old');
        fetchMock.mockRejectedValue(new Error('offline'));

        expect((await request('/')).name).toBe('old');
    });

    it('uses the cache when the network is too slow', async () => {
        vi.useFakeTimers();
        cached = reply(200, 'old');
        fetchMock.mockReturnValue(new Promise(() => {}));

        const response = request('/');
        await vi.advanceTimersByTimeAsync(5000);

        expect((await response).name).toBe('old');
    });

    it('never serves API data from the cache', async () => {
        cached = reply(200, 'old');
        fetchMock.mockResolvedValue(reply(502, 'live'));

        expect((await request('/api/metrics')).name).toBe('live');
    });
});
