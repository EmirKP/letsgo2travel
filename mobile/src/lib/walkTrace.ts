type Point = {latitude:number;longitude:number};
export type Snapshot = Point & { at:number; start:boolean };
export const MAX_SAMPLES = 1800;
export const MAX_TRACE_ACCURACY = 35;

// Only approximate fixes are kept in this in-memory recording. No second
// position watch or background task. Break the line after gaps or jumps.
export function appendFix(samples:Snapshot[], point:Point, accuracy:number|undefined, at:number) {
  if(samples.length>=MAX_SAMPLES || accuracy==null || !Number.isFinite(accuracy) || accuracy<0 || accuracy>MAX_TRACE_ACCURACY ||
     !Number.isFinite(at) || !Number.isFinite(point.latitude) || Math.abs(point.latitude)>90 ||
     !Number.isFinite(point.longitude) || Math.abs(point.longitude)>180) return false;
  const latitude=Math.round(point.latitude*10000)/10000;
  const longitude=Math.round(point.longitude*10000)/10000;
  const last=samples.at(-1);
  const seconds=last?(at-last.at)/1000:0;
  if(last && (seconds<5 || (latitude===last.latitude && longitude===last.longitude)))return false;
  const gap=last?Math.hypot(latitude-last.latitude,(((longitude-last.longitude+540)%360)-180)*Math.cos(latitude*Math.PI/180))*111195:0;
  if(last && gap<10 && seconds<60)return false;
  samples.push({latitude,longitude,at,start:!last||seconds>60||gap>seconds*6+20});
  return true;
}

// The native bridge accepts just a segment flag and rounded coordinates.
// Keep measurement time local to the recorder.
export function traceRows(samples:readonly Snapshot[]) {
  return samples.map(p=>[p.start?1:0,p.latitude.toFixed(4),p.longitude.toFixed(4)].join(',')).join('\n');
}

export function traceFile(samples:readonly Snapshot[]) {
  // No account, timestamps, trip names, elevation or photo metadata.
  return '<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="LetsGo2Travel" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>'+
    samples.map(({latitude,longitude,start},i)=>(start&&i?'</trkseg><trkseg>':'')+
      '<trkpt lat="'+latitude.toFixed(4)+'" lon="'+longitude.toFixed(4)+'"/>').join('')+'</trkseg></trk></gpx>';
}

export function frameReport(times:readonly number[]) {
  const intervals=times.slice(1).map((n,i)=>n-times[i]).filter(ms=>ms>0&&Number.isFinite(ms));
  if(intervals.length<2)return null;
  intervals.sort((a,b)=>a-b);
  return {fps:Math.round(intervals.length*1000/intervals.reduce((a,b)=>a+b,0)),
    p95:Math.round(intervals[Math.ceil(intervals.length*.95)-1]),slow:intervals.filter(ms=>ms>50).length};
}
