import * as T from 'three';

export class Performer {
  constructor(arena, x, color, hero) {
    this.root = new T.Group();
    arena.root.add(this.root);
    this.root.position.x = this.x = x;
    this.facing = hero ? 1 : -1;
    this.root.rotation.y = this.facing * 1.1;
    const mesh = (parent, kind, xyz, size, tone) => {
      const m = arena.mesh(kind, ...xyz, ...size, tone);
      parent.add(m);
      m.castShadow = true;
      return m;
    };
    this.body = new T.Group();
    this.root.add(this.body);
    mesh(this.body, 'tower', [0, 1.08, 0], [.86, .92, .49], color);
    mesh(this.body, 'box', [0, .83, .02], [.76, .13, .38], 0xd4ac69);
    mesh(this.body, 'orb', [0, 1.76, .02], [.42, .47, .41], 0xe3a478);
    mesh(this.body, 'orb', [0, 1.91, -.045], [.43, .27, .42], 0x302331);
    mesh(this.body, 'box', [0, 1.49, -.15], [.38, .11, .61], 0xf2cc87);
    this.arms = [-1, 1].map((side) => {
      const arm = new T.Group();
      arm.position.set(side * .4, 1.34, .01);
      this.body.add(arm);
      mesh(arm, 'tower', [0, -.20, 0], [.23, .48, .23], color);
      mesh(arm, 'orb', [0, -.46, 0], [.16, .20, .17], 0xe3a478);
      return arm;
    });
    this.legs = [-1, 1].map((side) => {
      const leg = new T.Group();
      leg.position.set(side * .2, .79, 0);
      this.root.add(leg);
      mesh(leg, 'tower', [0, -.3, 0], [.29, .65, .32], 0x322936);
      mesh(leg, 'box', [0, -.7, .075], [.29, .17, .44], 0x20242d);
      return leg;
    });
  }

  pose(style, time, release, active) {
    const drive = active ? Math.exp(-Math.abs(time - release) * (time < release ? 2.4 : 3.4)) : 0;
    const wind = active && time < release ? Math.sin(Math.PI * Math.max(0, time / release)) : 0;
    const guard = style === 'guard';
    const lift = style === 'lift';
    const sweep = style === 'pull';
    const bolt = style === 'lightning';
    const jab = style === 'punch' || bolt;
    this.root.position.x = this.x + this.facing * (drive * (guard ? -.15 : .67) - wind * .16);
    this.root.position.y = lift ? drive * .62 : 0;
    this.body.position.y = (guard ? -.23 : -.07) * drive + Math.sin(time * 3) * .021;
    this.body.rotation.set((guard ? -.16 : .21) * drive, (sweep ? -1.0 : .25) * drive, -.18 * wind);
    this.arms.forEach((arm, i) => {
      const side = i ? 1 : -1;
      arm.rotation.set(-.38 - drive * (lift ? 2.38 : guard ? 1.13 : jab && !i ? .23 : 1.38) + wind * .45,
        side * drive * (sweep ? 1.14 : bolt ? .42 : .16), side * (.29 + drive * (sweep ? 1.09 : .14)));
    });
    this.legs.forEach((leg, i) => leg.rotation.set((i ? -.29 : .27) * drive, 0, (i ? 1 : -1) * (.12 + .21 * drive)));
  }
}
