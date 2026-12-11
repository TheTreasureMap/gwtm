import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';

const { authState } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return {
		authState: writable({ isAuthenticated: true, user: null, token: 't', loading: false })
	};
});
vi.mock('$lib/stores/auth', () => ({ auth: { subscribe: authState.subscribe } }));

vi.mock('$lib/api', () => ({
	api: {
		instruments: {
			getInstruments: vi.fn().mockResolvedValue([{ id: 9, instrument_name: 'Sinistro' }])
		}
	}
}));

vi.mock('../teglon/teglon', async (importOriginal) => {
	const actual = await importOriginal<typeof import('../teglon/teglon')>();
	return { ...actual, teglon: { enabled: vi.fn(), table: vi.fn(), contours: vi.fn() } };
});

import { teglon } from '../teglon/teglon';
import EventExplorer from './EventExplorer.svelte';

const enabled = teglon.enabled as unknown as ReturnType<typeof vi.fn>;
const selectedAlert = { graceid: 'S1', alert_type: 'Initial' } as any;

beforeEach(() => vi.clearAllMocks());

describe('EventExplorer Suggested Pointings tab', () => {
	it('is not offered when Teglon is switched off', async () => {
		enabled.mockResolvedValue(false);
		render(EventExplorer, { selectedAlert, graceid: 'S1' });
		await vi.waitFor(() => expect(enabled).toHaveBeenCalled());
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.queryByRole('tab', { name: 'Suggested Pointings' })).toBeNull();
	});

	it('shows the Teglon panel in its tab and keeps it mounted on other tabs', async () => {
		enabled.mockResolvedValue(true);
		render(EventExplorer, { selectedAlert, graceid: 'S1' });

		const tab = await screen.findByRole('tab', { name: 'Suggested Pointings' });
		const instrument = await screen.findByRole('combobox', { hidden: true });
		expect(instrument.closest('[hidden]')).not.toBeNull();

		await fireEvent.click(tab);
		expect(instrument.closest('[hidden]')).toBeNull();

		await fireEvent.click(screen.getByRole('tab', { name: 'Summary' }));
		// Same element, so the panel (and any run it is following) was not torn down
		expect(screen.getByRole('combobox', { hidden: true })).toBe(instrument);
		expect(instrument.closest('[hidden]')).not.toBeNull();
	});
});
