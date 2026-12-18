// Compact elapsed time, in seconds. Hours remain part of the minute count.
export const durationClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
