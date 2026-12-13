const instructions = {
  base: [
    ['Выбери уровень RV', 'В «Расстановках по RV» открой нужный уровень и проверь состав построек. Сохрани текущую схему перед заменой.'],
    ['Настрой карту', 'Выбери постройку, задай рецепт и перетащи её на свободное место. Включай слои по одному, чтобы проверить температуру, свет и питание.'],
    ['Собери команду', 'Добавь своих анимо в коллекцию. Пометь бойцов, затем вернись к подбору состава на базе.']
  ],
  roster: [
    ['Собери коллекцию', 'Найди форму в каталоге и добавь своего анимо. Если экземпляров несколько, заведи для каждого отдельную карточку.'],
    ['Сравни кандидатов', 'Выбери до трёх анимо. Проверь их навыки и индивидуальные параметры.'],
    ['Оставь бойцов в резерве', 'Поставь метку «Для боя», чтобы исключить анимо из подбора на базу.']
  ],
  sync: [
    ['Скриншот', 'Выбери картинку из игры. Сверь найденные значки, укажи уровни, координаты и количество.'],
    ['Снимок', 'Подходит JSON из прежнего сервиса Aniimo. В нём должны быть данные базы или коллекции. Для обновления выбери свежий файл.'],
    ['Сверка', 'Проверь изменения до сохранения. Игра не получает команды. Сохранённая копия не обновляется из аккаунта автоматически.']
  ],
  analytics: [
    ['Внеси остатки', 'Добавь сырьё и монеты на склад. Запасы общие с разделом «Развитие RV».'],
    ['Проверь выпуск', 'Выбери период. Для рецептов без таймера укажи скорость работы в единицах за секунду, если она известна.'],
    ['Сравни рецепты', 'Проверь, как изменятся стоимость выпуска и остатки. Сохранение меняет только рецепты в местном черновике.']
  ],
  progression: [
    ['Задай цель', 'Выбери уровень RV и внеси текущие запасы. Планировщик рассчитает, сколько материалов осталось получить.'],
    ['Проверь производство', 'Открой расчёт нужного продукта и сверь сырьё с запасами. Расчёт времени не учитывает реальные простои в игре.']
  ]
};

export function mountGuide() {
  const title = document.querySelector('#page-title');
  const help = document.createElement('button');
  help.type = 'button';
  help.textContent = 'Как пользоваться';
  help.className = 'guide-trigger';
  const heading = document.createElement('div');
  heading.className = 'guide-heading';
  title.before(heading);
  heading.append(title,help);
  const dialog = document.createElement('dialog');
  dialog.className = 'guide-box';
  dialog.setAttribute('aria-labelledby','guide-title');
  document.body.append(dialog);
  function block(tag,text) {
    const node=document.createElement(tag);
    node.textContent=text;
    dialog.append(node);
    return node;
  }
  help.onclick=()=>{
    dialog.replaceChildren();
    block('h2',title.textContent).id='guide-title';
    const route=location.hash.slice(1).split('?')[0];
    const steps=Object.hasOwn(instructions,route)?instructions[route]:instructions.base;
    steps.forEach(([label,body],index)=>{
      block('h3',(index+1)+'. '+label);
      block('p',body);
    });
    block('aside','Это неофициальный планировщик. Вход в игру не нужен. Черновики и импортированные данные остаются в этом браузере. При очистке данных сайта они исчезнут. Передавай другим игрокам только схему, без исходного снимка аккаунта.');
    const close=block('button','Понятно');
    close.className='primary';
    close.onclick=()=>dialog.close();
    dialog.showModal();
  };
  window.addEventListener('hashchange',()=>dialog.close());
}
