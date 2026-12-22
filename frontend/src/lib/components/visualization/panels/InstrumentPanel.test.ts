import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import InstrumentPanel from './InstrumentPanel.svelte';

// Two instruments sharing a colour: visibility must follow the instrument, not the colour.
const footprintData = [
	{ id: 12, name: 'MASTER', color: '#f58231', contours: [] },
	{ id: 47, name: 'ZTF', color: '#f58231', contours: [] }
];

function setup(hiddenIds: Set<number> = new Set()) {
	const toggled = vi.fn();
	const toggledAll = vi.fn();
	const result = render(InstrumentPanel, {
		props: { footprintData, hiddenIds },
		// createEventDispatcher events, listened to the Svelte 5 way
		events: {
			toggleInstrument: (e: CustomEvent) => toggled(e.detail),
			toggleAllInstruments: (e: CustomEvent) => toggledAll(e.detail)
		}
	});
	return { ...result, toggled, toggledAll };
}

const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

describe('InstrumentPanel', () => {
	it('checks each instrument by its ID', () => {
		setup(new Set([12]));
		expect(box('MASTER').checked).toBe(false);
		expect(box('ZTF').checked).toBe(true);
	});

	it('reports the instrument ID when a box is toggled', async () => {
		const { toggled } = setup();
		await fireEvent.click(box('MASTER'));
		expect(toggled).toHaveBeenCalledWith({ id: 12, show: false });
	});

	it('keeps the checkboxes in step when the page changes what is hidden', async () => {
		const { rerender } = setup(new Set([12]));
		await rerender({ hiddenIds: new Set() });
		expect(box('MASTER').checked).toBe(true);
	});

	it('keeps instruments that share a name separate (MASTER is reported as several)', async () => {
		const masters = [
			{ id: 102, name: 'MASTER', color: '#fabebe', contours: [] },
			{ id: 103, name: 'MASTER', color: '#469990', contours: [] }
		];
		const toggled = vi.fn();
		const { rerender } = render(InstrumentPanel, {
			props: { footprintData: masters, hiddenIds: new Set<number>() },
			events: { toggleInstrument: (e: CustomEvent) => toggled(e.detail) }
		});
		const [first, second] = screen.getAllByLabelText('MASTER') as HTMLInputElement[];

		await fireEvent.click(first);
		expect(toggled).toHaveBeenCalledWith({ id: 102, show: false });

		await rerender({ hiddenIds: new Set([102]) });
		expect(first.checked).toBe(false);
		expect(second.checked).toBe(true);
	});

	it('hides all while any is shown, and shows all once all are hidden', async () => {
		const { toggledAll, rerender } = setup(new Set([12]));
		await fireEvent.click(screen.getByRole('button', { name: 'Hide all' }));
		expect(toggledAll).toHaveBeenLastCalledWith({ show: false });

		await rerender({ hiddenIds: new Set([12, 47]) });
		await fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
		expect(toggledAll).toHaveBeenLastCalledWith({ show: true });
	});
});
