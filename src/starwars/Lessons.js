export const LESSON = {
  cuts: { title:'1 · Blade cuts', prompt:'Land left, right and overhead cuts · or 3 tracked cuts', goals:['left','right','overhead'], next:'defense' },
  defense: { title:'2 · Droid defense', prompt:'Block early, parry on contact, return a bolt', goals:['guard','parry','deflect'], next:'cargo' },
  cargo: { title:'3 · Cargo control', prompt:'Push, pull, then grab and throw the cargo', goals:['push','pull','throw'], next:'mixed' },
  mixed: { title:'4 · Mixed drill', prompt:'Read the amber warnings while moving cargo', goals:[], next:null }
};

export const lessonKey = (id,wheels) => `lesson:${id}:${wheels ? 'assisted' : 'unassisted'}`;
export function firstLesson(progress) {
  return Object.keys(LESSON).find((id) => !progress[lessonKey(id,true)] && !progress[lessonKey(id,false)]) ?? 'mixed';
}

export function lessonReps(id, drills) {
  const distinct = LESSON[id].goals.filter((goal) => drills.includes(goal)).length;
  return id === 'cuts' ? Math.max(distinct,Math.min(3,drills.filter((move) => move === 'tracked-cut').length)) : distinct;
}