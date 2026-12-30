// macOS network (container af-net): HQ and consoles share this container's network, so they reach each other on 127.0.0.1 and
// only the HQ port is published. Apps, Live and previews are published on the Mac itself; this passes their ports through,
// so agents and scripts inside keep using localhost. New factories are picked up from the registry.
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { load } from './registry.mjs';
import { portsFor } from './ports.mjs';

/** Ports the given projects publish on the host. Consoles are not among them: they listen inside. Pure. */
export function hostPorts(projects) {
  return projects.filter((p) => p.slot).flatMap((p) => {
    const { CONSOLE_PORT, PREVIEW_PORT_BASE, ...rest } = portsFor(p.slot);
    return [...Object.values(rest), ...Array.from({ length: 200 }, (_, i) => PREVIEW_PORT_BASE + i)];
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const open = new Set();
  const forward = (port) => {
    open.add(port);
    net.createServer((a) => {
      const b = net.connect(port, 'host.docker.internal');
      a.pipe(b).pipe(a);
      a.on('error', () => b.destroy()); b.on('error', () => a.destroy());
    }).on('error', (e) => { open.delete(port); console.error(`port ${port}: ${e.message}`); }).listen(port, '127.0.0.1');
  };
  const sync = () => { for (const p of hostPorts(load().projects)) if (!open.has(p)) forward(p); };
  sync(); setInterval(sync, 2000);
}
