import { useSignal } from '@preact/signals';

import dropletsStill from './droplets-startup.jpg';

import './webgpu-required.css';

export function WebGpuRequired() {
  const copy = useSignal<'copied' | 'manual' | undefined>(undefined);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      copy.value = 'copied';
    } catch {
      copy.value = 'manual';
    }
  };

  return (
    <main class='webgpu-required' aria-labelledby='webgpu-required-title'>
      <img class='webgpu-required-backdrop' src={dropletsStill} alt='' />
      <section class='webgpu-required-card'>
        <h1 id='webgpu-required-title'>NabLab needs WebGPU</h1>
        <p role='alert'>This browser or device could not provide WebGPU.</p>
        <p>Use a browser and device with WebGPU enabled to calculate and render fields.</p>
        <div class='webgpu-required-actions'>
          <button type='button' onClick={() => window.location.reload()}>
            Try again
          </button>
          <button type='button' onClick={copyLink}>
            Copy link
          </button>
        </div>
        {copy.value && (
          <p role='status'>{copy.value === 'copied' ? 'Link copied.' : 'Copy the link below.'}</p>
        )}
        {copy.value === 'manual' && (
          <input
            type='text'
            aria-label='Link to copy'
            value={window.location.href}
            readOnly
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
      </section>
    </main>
  );
}
