const { board: current } = JSON.parse(board());
const status = current.properties.find(p => p.type === 'status' && p.options.some(o => o.name === '검토중'));
if (!status) throw Error('Review status missing');
const review = status.options.find(o => o.name === '검토중');
const results = [];
for (const c of current.cards.filter(c => c.propertyValues[status.id] === review.id)) {
  const { card: detail, childProgress } = JSON.parse(card(c.id));
  if (childProgress.done < childProgress.total) results.push({ key: detail.key, url: detail.url });
}
return results;
