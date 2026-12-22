import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';

// vi.mock factories are hoisted above imports, so the store they share is created in vi.hoisted.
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
			getInstruments: vi.fn().mockResolvedValue([
				{ id: 9, instrument_name: 'Sinistro', instrument_type: 1 },
				{ id: 47, instrument_name: 'ZTF', instrument_type: 1 }
			])
		}
	}
}));

vi.mock('./teglon', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./teglon')>();
	return {
		...actual,
		downloadJson: vi.fn(),
		teglon: {
			enabled: vi.fn(),
			table: vi.fn(),
			startPlannedRun: vi.fn(),
			run: vi.fn(),
			contours: vi.fn(),
			instrumentCounts: vi.fn().mockResolvedValue({ event: {}, reporting: {} })
		}
	};
});

import { api } from '$lib/api';
import { teglon, downloadJson } from './teglon';
import TeglonPanel from './TeglonPanel.svelte';

const mocked = teglon as unknown as Record<keyof typeof teglon, ReturnType<typeof vi.fn>>;

const TABLE = {
	graceid: 'S1',
	healpix_file: 'bayestar.fits',
	generated_at: null,
	detector: 'SINISTRO',
	band: 'r',
	pointings: [{ field_name: 'F1', ra: 10, dec: -20, prob: 0.2, cum_prob: 0.2, lum_dist: null }]
};

async function chooseInstrumentAndRequest() {
	const select = await screen.findByRole('combobox');
	await waitFor(() => expect(screen.getByRole('option', { name: 'Sinistro' })).toBeTruthy());
	await fireEvent.change(select, { target: { value: '9' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Get suggested pointings' }));
}

beforeEach(() => {
	vi.clearAllMocks();
	authState.set({ isAuthenticated: true, user: null, token: 't', loading: false });
	mocked.enabled.mockResolvedValue(true);
});

afterEach(() => {
	vi.useRealTimers();
});

describe('TeglonPanel', () => {
	it('renders nothing when Teglon is switched off', async () => {
		mocked.enabled.mockResolvedValue(false);
		const { container } = render(TeglonPanel, { graceid: 'S1' });
		await waitFor(() => expect(mocked.enabled).toHaveBeenCalled());
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(container.textContent?.trim()).toBe('');
		expect(api.instruments.getInstruments).not.toHaveBeenCalled();
		expect(mocked.table).not.toHaveBeenCalled();
		expect(mocked.contours).not.toHaveBeenCalled();
	});

	it('asks logged-out users to log in without calling Teglon', async () => {
		authState.set({ isAuthenticated: false, user: null, token: null, loading: false });
		render(TeglonPanel, { graceid: 'S1' });
		expect(await screen.findByText('Log in to see suggested pointings.')).toBeTruthy();
		expect(api.instruments.getInstruments).not.toHaveBeenCalled();
		expect(mocked.table).not.toHaveBeenCalled();
		expect(mocked.contours).not.toHaveBeenCalled();
	});

	it('cites the Teglon paper', async () => {
		render(TeglonPanel, { graceid: 'S1' });
		const link = await screen.findByRole('link', { name: 'arXiv:2609.10736' });
		expect(link.getAttribute('href')).toBe('https://arxiv.org/abs/2609.10736');
		expect(screen.getByText(/please cite: D\. A\. Coulter et al\. 2026/)).toBeTruthy();
	});

	it("shows Teglon's table for the chosen instrument", async () => {
		mocked.table.mockResolvedValue({ status: 200, data: TABLE });
		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		expect(await screen.findByText('F1')).toBeTruthy();
		expect(mocked.table).toHaveBeenCalledWith('S1', 9, false);
	});

	it('labels galaxy targets and shows their distances', async () => {
		mocked.table.mockResolvedValue({
			status: 200,
			data: {
				...TABLE,
				targets: 'galaxies',
				pointings: [
					{
						field_name: 'NGC 4993',
						ra: 197.4,
						dec: -23.4,
						prob: 0.2,
						cum_prob: 0.2,
						lum_dist: 40.2
					}
				]
			}
		});
		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		expect(await screen.findByText('NGC 4993')).toBeTruthy();
		expect(screen.getByText('Galaxy targets.')).toBeTruthy();
		expect(screen.getByRole('columnheader', { name: 'Galaxy' })).toBeTruthy();
		expect(screen.getByText('40')).toBeTruthy();
		expect(screen.getByText(/1\s+galaxy/)).toBeTruthy();
	});

	it('shows tile tables without the galaxy label', async () => {
		mocked.table.mockResolvedValue({ status: 200, data: TABLE });
		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		expect(await screen.findByText('F1')).toBeTruthy();
		expect(screen.queryByText('Galaxy targets.')).toBeNull();
		expect(screen.getByRole('columnheader', { name: 'Field' })).toBeTruthy();
		expect(screen.queryByRole('columnheader', { name: 'Dist (Mpc)' })).toBeNull();
	});

	it('polls a setup run and shows the table when it finishes', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		mocked.table
			.mockResolvedValueOnce({
				status: 404,
				data: { message: 'Teglon is setting up.', task_id: 'run-1', state: 'STARTED' }
			})
			.mockResolvedValueOnce({ status: 200, data: TABLE });
		mocked.run.mockResolvedValue({ status: 200, data: { task_id: 'run-1', state: 'SUCCESS' } });

		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		expect(await screen.findByText(/Teglon is setting up\./)).toBeTruthy();

		await vi.advanceTimersByTimeAsync(10000);
		expect(await screen.findByText('F1')).toBeTruthy();
		expect(mocked.run).toHaveBeenCalledWith('run-1');
	});

	it("shows a run's stage and time taken while it is followed, and clears them when done", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		mocked.startPlannedRun.mockResolvedValue({
			status: 202,
			data: { task_id: 'p-1', state: 'PENDING' }
		});
		mocked.run
			.mockResolvedValueOnce({ status: 200, data: { task_id: 'p-1', state: 'STARTED' } })
			.mockResolvedValueOnce({ status: 200, data: { task_id: 'p-1', state: 'SUCCESS' } });
		mocked.table.mockResolvedValue({ status: 200, data: TABLE });
		render(TeglonPanel, { graceid: 'S1' });
		await fireEvent.click(
			await screen.findByRole('checkbox', { name: 'Avoid fields others have planned' })
		);
		await chooseInstrumentAndRequest();

		const current = () => screen.getByRole('listitem', { current: 'step' }).textContent?.trim();
		await waitFor(() => expect(current()).toBe('Queued'));
		expect(screen.getByText(/checking again every 10 s/)).toBeTruthy();

		await vi.advanceTimersByTimeAsync(10000);
		await waitFor(() => expect(current()).toBe('Running'));
		// Ticks every second, so it must not be inside the announced status region
		expect(screen.getByText(/^0:1\d elapsed/).closest('[aria-hidden="true"]')).toBeTruthy();

		await vi.advanceTimersByTimeAsync(10000);
		expect(await screen.findByText('F1')).toBeTruthy();
		expect(screen.queryByRole('list', { name: 'Progress' })).toBeNull();
	});

	it("orders the instruments: this event's first, then other reporters, then the rest", async () => {
		const instruments = api.instruments as unknown as Record<string, ReturnType<typeof vi.fn>>;
		instruments.getInstruments.mockResolvedValueOnce([
			{ id: 9, instrument_name: 'Sinistro', nickname: 'Las Cumbres 1m' },
			{ id: 47, instrument_name: 'ZTF', nickname: 'None' },
			{ id: 5, instrument_name: 'Alpha', nickname: null }
		]);
		mocked.instrumentCounts.mockResolvedValueOnce({ event: { 9: 2 }, reporting: { 47: 596 } });
		render(TeglonPanel, { graceid: 'S1' });

		const groups = await waitFor(() => {
			const found = [...document.querySelectorAll('optgroup')];
			expect(found).toHaveLength(3);
			return found;
		});
		const labelled = groups.map((g) => [
			g.label,
			[...g.querySelectorAll('option')].map((o) => o.textContent?.trim())
		]);
		expect(labelled).toEqual([
			['Pointings for this event', ['Sinistro (Las Cumbres 1m)']],
			['Reported pointings for other events', ['ZTF']],
			['Other instruments', ['Alpha']]
		]);
		expect(mocked.instrumentCounts).toHaveBeenCalledWith('S1');
	});

	it('downloads the whole table, with its instrument, as JSON', async () => {
		const full = { ...TABLE, prob_type: '4D', cum_prob: 0.9 };
		mocked.table.mockResolvedValue({ status: 200, data: full });
		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		await fireEvent.click(await screen.findByRole('button', { name: 'Download JSON' }));
		expect(downloadJson).toHaveBeenCalledWith('teglon_S1_Sinistro.json', {
			...full,
			instrument_id: 9,
			instrument_name: 'Sinistro'
		});
	});

	it('offers no download for an empty table', async () => {
		mocked.table.mockResolvedValue({ status: 200, data: { ...TABLE, pointings: [] } });
		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		await screen.findByText('Teglon has no suggested pointings for this instrument.');
		expect(screen.queryByRole('button', { name: 'Download JSON' })).toBeNull();
	});

	it('starts a planned run first when avoiding planned pointings', async () => {
		mocked.startPlannedRun.mockResolvedValue({
			status: 200,
			data: { task_id: 'p-1', state: 'SUCCESS', reused: true }
		});
		mocked.table.mockResolvedValue({ status: 200, data: TABLE });
		render(TeglonPanel, { graceid: 'S1' });
		await fireEvent.click(
			await screen.findByRole('checkbox', { name: 'Avoid fields others have planned' })
		);
		await chooseInstrumentAndRequest();
		expect(await screen.findByText('F1')).toBeTruthy();
		expect(mocked.startPlannedRun).toHaveBeenCalledWith('S1', 9);
		expect(mocked.table).toHaveBeenCalledWith('S1', 9, true);
	});

	it('does not start polling after the panel is removed mid-request', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		let answer: (reply: unknown) => void = () => {};
		mocked.table.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const { unmount } = render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		unmount();
		// The reply arrives after the panel has gone; it must not schedule a poll.
		answer({ status: 404, data: { message: 'Setting up.', task_id: 'run-1', state: 'STARTED' } });
		await vi.advanceTimersByTimeAsync(30000);
		expect(mocked.run).not.toHaveBeenCalled();
	});

	it('clears the table when the event changes', async () => {
		mocked.table.mockResolvedValue({ status: 200, data: TABLE });
		const { rerender } = render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		await screen.findByText('F1');
		await rerender({ graceid: 'S2' });
		await waitFor(() => expect(screen.queryByText('F1')).toBeNull());
	});

	it('frees the button after a network error', async () => {
		mocked.table.mockRejectedValue(new Error('Network Error'));
		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		expect((await screen.findByRole('alert')).textContent).toContain(
			'Could not reach Treasure Map'
		);
		const button = screen.getByRole('button', {
			name: 'Get suggested pointings'
		}) as HTMLButtonElement;
		expect(button.disabled).toBe(false);
	});

	it('drops a pending job when the instrument changes', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		mocked.table.mockResolvedValue({
			status: 404,
			data: { message: 'Teglon is setting up.', task_id: 'run-1', state: 'STARTED' }
		});
		mocked.run.mockResolvedValue({ status: 200, data: { task_id: 'run-1', state: 'SUCCESS' } });
		render(TeglonPanel, { graceid: 'S1' });
		await chooseInstrumentAndRequest();
		await screen.findByText(/Teglon is setting up\./);

		await fireEvent.change(screen.getByRole('combobox'), { target: { value: '47' } });
		await vi.advanceTimersByTimeAsync(30000);
		expect(mocked.run).not.toHaveBeenCalled();
		expect(mocked.table).toHaveBeenCalledTimes(1);
		expect(screen.queryByText(/Teglon is setting up\./)).toBeNull();
	});

	describe('contours', () => {
		const contoursOf = (ra: number) => ({
			detection_overlays: [
				{
					color: '#e6194B',
					contours: [
						{
							polygon: [
								[ra, 2],
								[ra + 1, 4],
								[ra + 2, 6]
							]
						}
					]
				}
			]
		});

		// Behaves like Aladin: removing layers fires 'AL:GraphicOverlayLayer.removed' on its container,
		// one per layer, before the layer list is emptied.
		function fakeMap() {
			const aladinDiv = document.createElement('div');
			let live: unknown[] = [];
			const fire = (layer: unknown) =>
				aladinDiv.dispatchEvent(
					new CustomEvent('AL:GraphicOverlayLayer.removed', { detail: { layer } })
				);
			const aladin = {
				aladinDiv,
				addOverlay: vi.fn((layer: unknown) => live.push(layer)),
				removeOverlay: vi.fn((layer: unknown) => {
					if (!live.includes(layer)) return;
					fire(layer);
					live = live.filter((l) => l !== layer);
				}),
				removeOverlays: () => {
					live.forEach(fire);
					live = [];
				}
			};
			(window as unknown as { A: unknown }).A = {
				graphicOverlay: vi.fn((options: object) => ({
					options,
					polygons: [] as unknown[],
					addFootprints(p: unknown[]) {
						this.polygons.push(...p);
					}
				})),
				polygon: vi.fn((p: unknown) => p)
			};
			return { aladin, live: () => live };
		}

		const contoursBox = () =>
			screen.findByRole('checkbox', { name: "Show Teglon's contours on the map" });

		afterEach(() => {
			delete (window as unknown as { A?: unknown }).A;
		});

		it('draws in its own colour and keeps one layer when the sky map wipes its overlays', async () => {
			mocked.contours.mockResolvedValue({ status: 200, data: contoursOf(1) });
			const map = fakeMap();
			render(TeglonPanel, { graceid: 'S1', aladin: map.aladin });

			await fireEvent.click(await contoursBox());
			await waitFor(() => expect(map.live()).toHaveLength(1));
			expect(mocked.contours).toHaveBeenCalledWith('S1', false);
			expect((map.live()[0] as { options: object }).options).toMatchObject({ color: '#00e5ff' });

			// e.g. the time slider moving: every overlay is removed directly.
			map.aladin.removeOverlays();
			await waitFor(() => expect(map.live()).toHaveLength(1));
			expect(map.aladin.addOverlay).toHaveBeenCalledTimes(2);
			expect(mocked.contours).toHaveBeenCalledTimes(1);
		});

		it('removes only its layer, and does not put it back, when unticked', async () => {
			mocked.contours.mockResolvedValue({ status: 200, data: contoursOf(1) });
			const map = fakeMap();
			render(TeglonPanel, { graceid: 'S1', aladin: map.aladin });
			const box = await contoursBox();
			await fireEvent.click(box);
			await waitFor(() => expect(map.live()).toHaveLength(1));

			await fireEvent.click(box);
			await waitFor(() => expect(map.live()).toHaveLength(0));
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(map.live()).toHaveLength(0);
			expect(map.aladin.addOverlay).toHaveBeenCalledTimes(1);
		});

		it('removes its layer when the panel goes and refetches for a new event', async () => {
			mocked.contours.mockResolvedValue({ status: 200, data: contoursOf(1) });
			const map = fakeMap();
			const { rerender, unmount } = render(TeglonPanel, { graceid: 'S1', aladin: map.aladin });
			await fireEvent.click(await contoursBox());
			await waitFor(() => expect(map.live()).toHaveLength(1));

			await rerender({ graceid: 'S2', aladin: map.aladin });
			await waitFor(() => expect(mocked.contours).toHaveBeenCalledWith('S2', false));
			await waitFor(() => expect(map.live()).toHaveLength(1));

			unmount();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(map.live()).toHaveLength(0); // and not quietly put back after the panel has gone
		});

		it('takes out planned sky, drawing only the newest reply', async () => {
			let first: (reply: unknown) => void = () => {};
			mocked.contours
				.mockReturnValueOnce(new Promise((resolve) => (first = resolve)))
				.mockResolvedValueOnce({ status: 200, data: contoursOf(50) });
			const map = fakeMap();
			render(TeglonPanel, { graceid: 'S1', aladin: map.aladin });
			await fireEvent.click(await contoursBox());
			await fireEvent.click(
				screen.getByRole('checkbox', { name: 'Avoid fields others have planned' })
			);
			await waitFor(() => expect(mocked.contours).toHaveBeenCalledWith('S1', true));
			await waitFor(() => expect(map.live()).toHaveLength(1));

			first({ status: 200, data: contoursOf(1) }); // the stale, completed-only reply arrives late
			await new Promise((resolve) => setTimeout(resolve, 0));
			map.aladin.removeOverlays(); // a redraw must bring back the newest contours, not the stale ones
			await waitFor(() => expect(map.aladin.addOverlay).toHaveBeenCalledTimes(2));
			expect(map.live()).toHaveLength(1);
			expect((map.live()[0] as { polygons: number[][][] }).polygons[0][0][0]).toBe(50);
		});

		it("does not draw on the map's dead viewer while the page is torn down", async () => {
			mocked.contours.mockResolvedValue({ status: 200, data: contoursOf(1) });
			const map = fakeMap();
			const { unmount } = render(TeglonPanel, { graceid: 'S1', aladin: map.aladin });
			await fireEvent.click(await contoursBox());
			await waitFor(() => expect(map.live()).toHaveLength(1));

			// AladinVisualization removes every overlay as it is destroyed, then the panel goes.
			map.aladin.removeOverlays();
			unmount();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(map.live()).toHaveLength(0);
			expect(map.aladin.addOverlay).toHaveBeenCalledTimes(1);
		});

		it('moves the layer to a new viewer', async () => {
			mocked.contours.mockResolvedValue({ status: 200, data: contoursOf(1) });
			const oldMap = fakeMap();
			const { rerender } = render(TeglonPanel, { graceid: 'S1', aladin: oldMap.aladin });
			await fireEvent.click(await contoursBox());
			await waitFor(() => expect(oldMap.live()).toHaveLength(1));

			const newMap = fakeMap();
			await rerender({ graceid: 'S1', aladin: newMap.aladin });
			await waitFor(() => expect(newMap.live()).toHaveLength(1));
			expect(oldMap.live()).toHaveLength(0);
			expect(mocked.contours).toHaveBeenCalledTimes(1);
		});
	});
});
