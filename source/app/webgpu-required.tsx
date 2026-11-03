import './webgpu-required.css';

export function WebGpuRequired() {
  return (
    <main class='webgpu-required' aria-labelledby='webgpu-required-title'>
      <section class='webgpu-required-card' role='alert'>
        <p class='webgpu-required-kicker'>Browser requirement</p>
        <h1 id='webgpu-required-title'>WebGPU is required</h1>
        <p>This browser or device could not provide WebGPU.</p>
        <p>
          The Marching Squares explorer uses WebGPU to calculate and render fields. Use a browser and device
          that provide WebGPU to run it.
        </p>
      </section>
    </main>
  );
}
