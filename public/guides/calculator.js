const form = document.querySelector('#premium-calculator');
form?.addEventListener('submit', event => {
  event.preventDefault();
  const values = new FormData(form);
  const spot = Number(values.get('spot'));
  const ounces = Number(values.get('ounces'));
  const total = Number(values.get('total'));
  const output = form.querySelector('output');
  if (![spot, ounces, total].every(value => Number.isFinite(value) && value > 0)) {
    output.textContent = 'Enter a positive number in every field.';
    return;
  }
  const metal = spot * ounces;
  const money = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value);
  output.textContent = `Reference metal value: ${money(metal)}. Total per fine troy ounce: ${money(total/ounces)}. Difference from reference: ${money(total-metal)} (${((total/metal-1)*100).toFixed(2)}%). Your total may include shipping, tax and payment costs; this is not a measure of dealer profit.`;
});
