/** Aim pointer with one ring per bow charge level. */
const ring = (cls: string, r: number) =>
  `<circle class="track ${cls}" r="${r}"/><circle class="fill ${cls}" r="${r}" pathLength="100" transform="rotate(-90)"/>`;

export class Reticle {
  private root = document.createElement('div');
  private style = document.createElement('style');
  private level = -1;

  constructor(mount: HTMLElement, onRecenter: () => void) {
    this.style.textContent = CSS;
    document.head.appendChild(this.style);
    this.root.className = 'rt';
    this.root.innerHTML = `<svg viewBox="-60 -60 120 120">
      <circle class="dot" r="3"/><path class="hair" d="M-13 0H-7M7 0H13M0 7V13"/>
      ${ring('r1', 22)}${ring('r2', 34)}
      <circle class="burst" r="34"/><circle class="orbit" r="43"/></svg>
      <span></span>
      <button data-ui class="ac-icon-btn" aria-label="Recenter aim" title="Recenter aim">&#8982;</button>`;
    this.root.querySelector('button')!.addEventListener('click', onRecenter);
    mount.appendChild(this.root);
  }

  /** charge: seconds held (-1 = not drawing). off: -1 / 1 = monster is out of view to the left / right. */
  update(on: boolean, charge: number, times: number[], onTarget: boolean, x = 0, y = 0): void {
    this.root.style.display = on ? '' : 'none';
    if (!on) return;
    let level = 0;
    times.forEach((t, i) => {
      const from = i ? times[i - 1] : 0;
      const f = Math.max(0, Math.min(1, (charge - from) / (t - from)));
      this.root.querySelector<SVGElement>(`.fill.r${i + 1}`)!.style.strokeDashoffset = `${100 - f * 100}`;
      if (charge >= t) level = i + 1;
    });
    if (charge < 0) level = -1;
    if (level !== this.level) {
      this.level = level;
      this.root.dataset.level = `${level}`;
      this.root.querySelector('span')!.textContent = level === 2 ? 'FULL DRAW' : level === 1 ? 'DRAWN' : '';
    }
    this.root.classList.toggle('hit', onTarget);
    this.root.style.setProperty('--x', `${x}px`);
    this.root.style.setProperty('--y', `${y}px`);
  }

  dispose(): void {
    this.root.remove();
    this.style.remove();
  }
}

const CSS = `
.rt{position:absolute;inset:0;pointer-events:none;z-index:11}
.rt svg{position:absolute;left:var(--x);top:var(--y);width:150px;height:150px;margin:-75px;overflow:visible;fill:none;filter:drop-shadow(0 0 2px #000)}
.rt .dot{fill:#fff}.rt .hair{stroke:#fff;stroke-width:2}
.rt.hit .dot{fill:#ff3a2a}.rt.hit .hair{stroke:#ff3a2a}
.rt .track{stroke:rgba(255,255,255,.3);stroke-width:2;stroke-dasharray:3 3}
.rt .fill{stroke-width:5;stroke-dasharray:100;stroke-dashoffset:100}
.rt .fill.r1{stroke:#ffc233}.rt .fill.r2{stroke:#ff4a20}
.rt[data-level="-1"] .track,.rt[data-level="-1"] .fill{opacity:0}
.rt .burst,.rt .orbit{opacity:0;stroke-width:3}
.rt[data-level="1"] .burst{stroke:#ffc233;animation:rtburst .45s ease-out}
.rt[data-level="1"] .fill.r1{animation:rtthick .3s}
.rt[data-level="2"] .burst{stroke:#ff4a20;animation:rtburst .5s ease-out 2}
.rt[data-level="2"] .orbit{opacity:1;stroke:#ffd0a0;stroke-dasharray:12 55.5;animation:rtspin 1.2s linear infinite}
.rt[data-level="2"] .fill{animation:rtpulse .25s infinite alternate}
@keyframes rtburst{from{opacity:1;transform:scale(.6)}to{opacity:0;transform:scale(1.7)}}
@keyframes rtthick{50%{stroke-width:11}}
@keyframes rtpulse{to{stroke-width:8}}
@keyframes rtspin{to{transform:rotate(360deg)}}
.rt span{position:absolute;top:calc(var(--y) + 70px);left:var(--x);transform:translateX(-50%);white-space:nowrap;text-align:center;font:900 13px var(--ac-font);letter-spacing:.2em;color:#ffc233;text-shadow:0 1px 4px #000}
.rt[data-level="2"] span{color:#ff7a50}
.rt button{position:absolute;right:calc(16px + var(--ac-safe-r, 0px));bottom:calc(96px + var(--ac-safe-b));pointer-events:auto;font-size:24px}
`;
