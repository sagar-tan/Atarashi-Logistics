/**
 * Runs before first paint: turns on the hidden start states only when motion is allowed, and
 * turns them off again if the motion scripts have not started within 3 seconds.
 */
export const MOTION_GUARD = `(function(){try{if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;var d=document.documentElement;d.classList.add('motion');setTimeout(function(){if(!window.__motionReady)d.classList.remove('motion')},3000)}catch(e){}})();`;
