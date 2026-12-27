import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { app } from '../../server';
import si from 'systeminformation';

const cp = require('child_process');
const GB = 1024 ** 3;

describe('Memory figures', () => {
    const ORIGINAL_ENV = { ...process.env };

    beforeEach(() => {
        process.env.BANDWIDTH_STORE_PATH = '/tmp/vps-dashboard-memory-test.json';
        // Mostly file cache: almost nothing is free, but most of it is available.
        vi.spyOn(si, 'mem').mockResolvedValue({ total: 10 * GB, free: 0.2 * GB, used: 9.8 * GB, available: 6 * GB });
        vi.spyOn(si, 'currentLoad').mockResolvedValue({ currentLoad: 1 });
        vi.spyOn(si, 'fsSize').mockResolvedValue([]);
        vi.spyOn(si, 'networkStats').mockResolvedValue([]);
        vi.spyOn(si, 'processes').mockResolvedValue({
            list: [{ pid: 1, name: 'sqlservr', command: 'sqlservr', mem: 10, cpu: 0, memVsz: 5 * 1024 * 1024, memRss: 1024 * 1024 }]
        });
        vi.spyOn(cp, 'exec').mockImplementation((cmd, opts, cb) => cb(null, ''));
    });

    afterEach(() => {
        process.env = { ...ORIGINAL_ENV };
        vi.restoreAllMocks();
    });

    it('does not count reclaimable cache as used memory', async () => {
        const metrics = await request(app).get('/api/metrics').expect(200);
        expect(metrics.body.memory.usage).toBe(40);
        expect(metrics.body.memory.used).toBe('4 GB');

        const processes = await request(app).get('/api/processes').expect(200);
        expect(processes.body.breakdown.used).toBe('4 GB');
    });

    it('shows the RAM each process occupies, converting from KB', async () => {
        const res = await request(app).get('/api/processes').expect(200);
        expect(res.body.processes[0].memoryBytes).toBe(GB);
        expect(res.body.processes[0].memoryFormatted).toBe('1 GB');
    });
});
