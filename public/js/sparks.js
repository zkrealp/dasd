(function () {
  if (document.getElementById('spark-field')) return;
  var field = document.createElement('div');
  field.id = 'spark-field';
  field.className = 'spark-field';
  document.body.appendChild(field);

  var COUNT = 12;
  for (var i = 0; i < COUNT; i++) {
    var s = document.createElement('span');
    s.className = 'spark';
    var size = 3 + Math.random() * 5;
    s.style.width = size + 'px';
    s.style.height = size + 'px';
    s.style.left = Math.random() * 100 + '%';
    s.style.animationDuration = (9 + Math.random() * 10) + 's';
    s.style.animationDelay = (Math.random() * 12) + 's';
    field.appendChild(s);
  }
})();
