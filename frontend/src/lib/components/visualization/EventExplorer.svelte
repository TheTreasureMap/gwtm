<script lang="ts">
	import { createEventDispatcher } from 'svelte';
	import type { GWAlertSchema } from '$lib/api';
	import { LoadingState, AlertBanner } from '$lib/components/ui';
	import SummaryTab from './tabs/SummaryTab.svelte';
	import CoverageCalculatorTab from './tabs/CoverageCalculatorTab.svelte';
	import RenormalizeSkyMapTab from './tabs/RenormalizeSkyMapTab.svelte';
	import TeglonPanel from '../teglon/TeglonPanel.svelte';

	export let selectedAlert: GWAlertSchema | null = null;
	export let loading: boolean = false;
	export let coverageLoading: boolean = false;
	export let error: string = '';
	export let plotlyContainer: HTMLDivElement | null = null;
	export let instruments: Array<{ id: number; name: string }> = [];
	// For the Suggested Pointings tab, which draws Teglon's contours on the sky map
	export let graceid: string = '';
	export let aladin: any = null;

	// Set by TeglonPanel; the tab is offered only when Teglon is switched on
	let teglonEnabled = false;

	const dispatch = createEventDispatcher<{
		calculateCoverage: Record<string, unknown>;
		visualizeRenormalizedSkymap: void;
		downloadRenormalizedSkymap: void;
	}>();

	let activeTab = 'info';

	function handleCalculateCoverage(event: CustomEvent) {
		dispatch('calculateCoverage', event.detail);
	}

	function handleVisualizeRenormalizedSkymap() {
		dispatch('visualizeRenormalizedSkymap');
	}

	function handleDownloadRenormalizedSkymap() {
		dispatch('downloadRenormalizedSkymap');
	}
</script>

{#if loading}
	<div class="mt-4">
		<LoadingState message="Loading event data..." />
	</div>
{:else if error}
	<div class="mt-4">
		<AlertBanner variant="error" title="Error" dismissible>
			{error}
		</AlertBanner>
	</div>
{:else}
	<div class="mt-4">
		<div role="tablist" class="tabs tabs-bordered mb-4">
			<button
				role="tab"
				class="tab"
				class:tab-active={activeTab === 'info'}
				on:click={() => (activeTab = 'info')}>Summary</button
			>
			<button
				role="tab"
				class="tab"
				class:tab-active={activeTab === 'coverage'}
				on:click={() => (activeTab = 'coverage')}>Coverage Calculator</button
			>
			<button
				role="tab"
				class="tab"
				class:tab-active={activeTab === 'renorm'}
				on:click={() => (activeTab = 'renorm')}>Renormalize Skymap</button
			>
			{#if teglonEnabled}
				<button
					role="tab"
					class="tab"
					class:tab-active={activeTab === 'teglon'}
					on:click={() => (activeTab = 'teglon')}>Suggested Pointings</button
				>
			{/if}
		</div>

		{#if activeTab === 'info'}
			<SummaryTab {selectedAlert} />
		{:else if activeTab === 'coverage'}
			<CoverageCalculatorTab
				bind:plotlyContainer
				{instruments}
				loading={coverageLoading}
				on:calculate={handleCalculateCoverage}
			/>
		{:else if activeTab === 'renorm'}
			<RenormalizeSkyMapTab
				on:download={handleDownloadRenormalizedSkymap}
				on:visualize={handleVisualizeRenormalizedSkymap}
			/>
		{/if}
	</div>
{/if}

<!-- Outside the blocks above, and hidden rather than removed, so switching tabs (or the
     event data reloading) doesn't stop a Teglon run or take its contours off the map. -->
{#if graceid}
	<div class="mt-4" hidden={loading || !!error || activeTab !== 'teglon'}>
		<TeglonPanel {graceid} {aladin} bind:enabled={teglonEnabled} />
	</div>
{/if}
