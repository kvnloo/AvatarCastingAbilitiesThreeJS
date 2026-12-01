import { BUTTON } from '../force/sources/WiimoteReports.js';

export function dojoReplay(tracked = false) {
  const samples = [];
  for (let at = 0; at <= 13740; at += 20) {
    const swing = [[800,1],[1600,-1],[2120,2]].find(([start]) => at >= start && at < start+100)?.[1];
    let buttons = (at >= 2460 && at < 2780) || (at >= 5540 && at < 6180) ? BUTTON.B : 0;
    if (at >= 8200 && at < 8810) buttons = BUTTON.A|BUTTON.UP;
    if (at >= 9640 && at < 10300) buttons = BUTTON.A|BUTTON.DOWN;
    if (at >= 11100 && at < 12200) buttons = BUTTON.A|(at > 11800 ? BUTTON.UP : BUTTON.RIGHT);
    const accel = swing === 2 ? [0,-0.15,0] : [swing ?? 0,1,0];
    const pulse = (start, end, rate) => at >= start && at < end ? rate : 0;
    const yaw = pulse(700,900,-4)+pulse(1040,1300,5)+pulse(1580,1860,-4)+pulse(2050,2300,2.5);
    const pitch = pulse(2420,2700,3.8)+pulse(2740,3000,-3.8);
    const data = { buttons, accel, gyro: tracked ? [pitch,yaw,0] : null, ir: [[0.5,0.71]], nunchuk: null };
    samples.push({ source: 'wiimote', mode:'sim', at, data });
  }
  return { version: 1, samples };
}
