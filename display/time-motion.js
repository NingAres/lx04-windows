(function () {
  const fields = new WeakMap();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function changeDigit(slot, value, animate) {
    const digit = slot.firstChild;
    const previous = digit.textContent;
    if (previous === value) return;
    if (slot.finishMotion) slot.finishMotion();
    digit.textContent = value;
    if (!animate || !digit.animate) return;

    const outgoing = digit.cloneNode(false);
    outgoing.textContent = previous;
    outgoing.setAttribute('aria-hidden', 'true');
    outgoing.style.cssText = 'position:absolute;top:0;left:0;pointer-events:none';
    slot.appendChild(outgoing);
    const options = {duration:210, easing:'cubic-bezier(.2,0,0,1)'};
    const enter = digit.animate([{opacity:0, transform:'translateY(.22em)'},
                                 {opacity:1, transform:'translateY(0)'}], options);
    const leave = outgoing.animate([{opacity:1, transform:'translateY(0)'},
                                    {opacity:0, transform:'translateY(-.22em)'}], options);
    function finish() {
      if (slot.finishMotion !== finish) return;
      slot.finishMotion = null;
      enter.onfinish = null;
      enter.cancel();
      leave.cancel();
      slot.removeChild(outgoing);
    }
    slot.finishMotion = finish;
    enter.onfinish = finish;
  }

  window.renderTimeDigits = function (element, text, visible) {
    const pattern = text.replace(/[0-9]/g, '0');
    let field = fields.get(element);
    if (!field || pattern !== field.pattern || element.firstChild !== field.first) {
      element.textContent = '';
      const slots = [];
      text.split(/([0-9])/).forEach(function (part) {
        if (!part) return;
        if (!/^[0-9]$/.test(part)) {
          element.appendChild(document.createTextNode(part));
          return;
        }
        const slot = document.createElement('span');
        slot.style.cssText = 'display:inline-block;position:relative;font-variant-numeric:tabular-nums';
        const digit = document.createElement('span');
        digit.style.display = 'inline-block';
        digit.textContent = part;
        slot.appendChild(digit);
        element.appendChild(slot);
        slots.push(slot);
      });
      field = {pattern:pattern, slots:slots, first:element.firstChild};
      fields.set(element, field);
      return;
    }
    const animate = visible !== false && !document.hidden && !reducedMotion.matches;
    const digits = text.match(/[0-9]/g) || [];
    field.slots.forEach(function (slot, index) { changeDigit(slot, digits[index], animate); });
  };
}());
