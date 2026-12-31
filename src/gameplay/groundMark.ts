/**
 * How the ground tells that something is about to land on it, shared by creatures, rocks and set
 * pieces: a shadow that gathers from the middle outwards, dark cracks that run out with it, and a torn
 * band of dust that glows warmer. When the shadow reaches the rim, the blow falls.
 */
export const GROUND_MARK_GLSL = /* glsl */ `
float gmHash( vec2 p ) {
  p = fract( p * vec2( 0.1031, 0.1137 ) );
  p += dot( p, p.yx + 33.33 );
  return fract( ( p.x + p.y ) * p.x * 7.13 + p.y );
}
float gmNoise( vec2 x ) {
  vec2 i = floor( x );
  vec2 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( gmHash( i ), gmHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( gmHash( i + vec2( 0.0, 1.0 ) ), gmHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
// at: metres from the middle; reach: metres to the rim; p: 0..1, time that has passed.
vec4 groundMark( vec2 at, float reach, float p ) {
  float d = length( at );
  float r = d / reach;
  float broad = gmNoise( at * 1.3 + reach * 7.0 );
  float fine = gmNoise( at * 5.0 + 11.0 );
  float rag = r + ( broad - 0.5 ) * 0.12 + ( fine - 0.5 ) * 0.05;
  float front = 0.2 + 0.76 * p;
  float inside = 1.0 - smoothstep( 0.9, 1.0, rag );
  float gathered = 1.0 - smoothstep( front - 0.22, front, rag );
  float shade = inside * ( 0.3 + 0.1 * p ) + gathered * inside * ( 0.26 + 0.24 * p );
  // Cracks: crooked dark spokes, some longer than others, running out just behind the shadow. Seen
  // from too flat an angle they would blur into one another, so they give way to the shadow there.
  float turns = atan( at.x, at.y ) * 1.43 + ( broad - 0.5 ) * 1.5 + ( fine - 0.5 ) * 0.3;
  float spoke = floor( turns );
  float off = abs( fract( turns ) - 0.5 ) * d * 0.7;
  float wide = 0.04 + 0.05 * p;
  float run = front * ( 0.7 + 0.45 * gmHash( vec2( spoke, 3.0 ) ) );
  float crack = ( 1.0 - smoothstep( wide * 0.4, wide, off ) ) * ( 1.0 - smoothstep( run - 0.12, run, r ) ) * smoothstep( 0.0, 0.12, r ) * inside;
  crack *= 1.0 - smoothstep( 0.1, 0.35, fwidth( d ) );
  // Dust shaken loose along the rim: a broad, torn band, warming as the moment comes.
  float band = ( rag - 0.86 ) / 0.17;
  float rim = exp( - band * band ) * ( 0.35 + 0.45 * p ) * ( 0.35 + 0.65 * smoothstep( 0.2, 0.8, fine * 0.5 + broad * 0.6 ) );
  float pale = rim * ( 1.0 - 0.7 * crack );
  float alpha = max( max( shade, crack * 0.85 ), pale );
  vec3 light = mix( vec3( 0.62, 0.55, 0.47 ), vec3( 1.0, 0.42, 0.16 ), 0.15 + 0.75 * p );
  return vec4( mix( vec3( 0.045, 0.04, 0.06 ), light, clamp( pale / max( alpha, 0.001 ), 0.0, 1.0 ) ), alpha );
}
`;
