const test = require('node:test');
const assert = require('node:assert/strict');
const {reviewStops} = require('../assets/territory/day-trace.js');
const {wholeShiftSlots} = require('../assets/territory/watch.js');

const start = Date.parse('2026-12-29T05:30:00Z') / 1000;
const fixes = (seconds, lat = 54) => Array.from({length: Math.floor(seconds/60) + 1}, (_, i) => [lat, 28, start + i*60]);
const stop = track => reviewStops({scopedTrack:track});

test('review requires strictly more than 30 minutes at the same place', () => {
  const track=fixes(1800);
  assert.equal(stop(track).length,0);
  assert.equal(stop([...track,[54,28,start+1801]]).length,1);
  assert.equal(stop(fixes(1260)).length,0);
});
test('a signal gap, poor accuracy or a move cannot join two short stops', () => {
  const track=fixes(2400);
  assert.equal(stop(track.filter((_,i)=>i<16||i>23)).length,0);
  assert.equal(stop(track.map((p,i)=>i===20?[54.01,p[1],p[2]]:p)).length,0);
  const display=track.map(([lat,lng,t],i)=>({lat,lng,t:new Date(t*1000),accuracy:i===20?180:15}));
  assert.equal(reviewStops({display_route_points:display}).length,0);
});
test('planned visits and home intervals are excluded while unknown stops retain their observed times', () => {
  const track=fixes(2400), expected=new Date(start*1000).toISOString();
  for(const classification of ['planned_tt','home','start_zone']){
    assert.equal(reviewStops({scopedTrack:track,physical_stops:[{classification,lat:54,lng:28,start_at:expected,end_at:new Date((start+2400)*1000)}]}).length,0);
  }
  assert.equal(stop(track)[0].start_at,expected);
});
test('a fully allocated shift is identified separately from genuine visit durations', () => {
  const row=(a,b,n)=>({planned_start:a,planned_end:b,planned_minutes:n});
  assert.equal(wholeShiftSlots([row('09:00','13:30',270),row('13:30','18:00',270)],540,1080),true);
  assert.equal(wholeShiftSlots([row('09:00','13:30',20),row('13:30','18:00',25)],540,1080),false);
});
