import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { app } from '../../server';
import si from 'systeminformation';

const cp = require('child_process');

describe('Process list cache', () => {
    const ORIGINAL_ENV = { ...process.env };
    let processes;

    beforeEach(() => {
        process.env.PROCESS_CACHE_TTL_MS = '5000';
        delete process.env.DASHBOARD_API_TOKEN;
        processes = vi.spyOn(si, 'processes').mockResolvedValue({
            list: [{ pid: 123, name: 'java', command: 'java -jar minecraft.jar', mem: 5, cpu: 1 }]
        });
        vi.spyOn(si, 'mem').mockResolvedValue({ total: 100, used: 60, free: 40 });
        vi.spyOn(si, 'currentLoad').mockResolvedValue({ currentLoad: 1, cpus: [] });
        vi.spyOn(cp, 'exec').mockImplementation((cmd, opts, cb) => cb(null, ''));
        vi.spyOn(process, 'kill').mockImplementation(() => true);
    });

    afterEach(() => {
        process.env = { ...ORIGINAL_ENV };
        vi.restoreAllMocks();
    });

    it('shares one read between the detail views and drops it after a kill', async () => {
        await request(app).get('/api/processes').expect(200);
        await request(app).get('/api/cpu/details').expect(200);
        expect(processes).toHaveBeenCalledTimes(1);

        await request(app).post('/api/processes/123/kill').expect(200);
        const readsForKill = processes.mock.calls.length;

        await request(app).get('/api/processes').expect(200);
        expect(processes.mock.calls.length).toBe(readsForKill + 1);
    });
});
