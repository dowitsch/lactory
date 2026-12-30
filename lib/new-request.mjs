// "Try again" / "Continue" on an unfinished setup may only know the slug: fill in what the first attempt was given. Pure.
export function retryRequest(slug, { name = '', pitch = '', prodUrl = '', design = '' }, saved, entry) {
  return {
    name: name && name !== slug ? name : saved?.name || entry?.title || name,
    pitch: pitch || saved?.pitch || '',
    prodUrl: prodUrl || saved?.prodUrl || '',
    ...(design || saved?.design ? { design: design || saved.design } : {}),
  };
}
