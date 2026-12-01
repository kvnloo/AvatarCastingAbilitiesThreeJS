import { BUTTON } from '../force/sources/WiimoteReports.js';

export function dojoReplay(tracked = false) {
  const samples = [];
  for (let at = 0; at <= (tracked ? 3520 : 16500); at += 20) {
    const swing = [[800,1],[1600,-1],[2120,2]].find(([start]) => at >= start && at < start+100)?.[1];
    let buttons = (at >= 2460 && at < 2780) || (at >= 5540 && at < 6180) ? BUTTON.B : 0;
    if (at >= 7720 && at < 8520) buttons = BUTTON.B;
    if (at >= 8540 && at < 9150) buttons = BUTTON.A|BUTTON.UP;
    if (at >= 9640 && at < 10300) buttons = BUTTON.A|BUTTON.DOWN;
    if (at >= 11100 && at < 12200) buttons = BUTTON.A|(at > 11800 ? BUTTON.UP : BUTTON.RIGHT);
    if (at >= 13600 && at < 14200) buttons = BUTTON.A|BUTTON.RIGHT;
    const nunchuk = at >= 14900 && at < 15400 ? { c:true,z:false,stick:[0,0],accel:[0,0,.8] } : at === 15800 ? { c:false,z:false,stick:[0,0],accel:[0,0,0] } : null;
    const accel = swing === 2 ? [0,-0.15,0] : [swing ?? 0,1,0];
    const pulse = (start, end, rate) => at >= start && at < end ? rate : 0;
    const yaw = pulse(700,900,-4)+pulse(1040,1300,5)+pulse(1580,1860,-4)+pulse(2050,2300,2.5);
    const pitch = pulse(300,670,-1.45)+pulse(2420,2700,3.8)+pulse(2740,3000,-3.8);
    const ir = at >= 13600 ? [[.5,.64]] : [[.5,.71]];
    const data = { buttons, accel, gyro: tracked ? [pitch,yaw,0] : null, ir, nunchuk };
    samples.push({ source: 'wiimote', mode:'sim', at, data });
  }
  return { version: 1, samples };
}
