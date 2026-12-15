import {mountGuide} from './guide.js';
mountGuide();
const routes = {
  base: {
    title: 'План базы',
    description: 'Расставь постройки, выбери рецепты и собери рабочий состав.',
    load: () => import('./base.js').then(module => module.renderBase)
  },
  roster: {
    title: 'Анимо',
    description: 'Собери свою коллекцию и выбери, кого оставить для боя и кому поручить работу на базе.',
    load: () => import('./roster.js').then(module => module.renderRoster)
  },
  sync: {
    title: 'Импорт из игры',
    description: 'Загрузи файл, вставь код схемы или распознай скриншот. До сохранения можно проверить изменения. Всё обрабатывается в браузере.',
    load: () => import('./sync.js').then(module => module.renderSync)
  },
  analytics: {
    title: 'Аналитика базы',
    description: 'Проверь выпуск и запасы, сравни рецепты и спланируй следующий уровень.',
    load: () => import('./analytics.js').then(module => module.renderAnalytics)
  },
  progression: {
    title: 'Развитие RV',
    description: 'Сверь запасы с требованиями уровня и рассчитай, сколько материалов ещё нужно произвести.',
    load: () => import('./progression.js').then(module => module.renderProgression)
  }
};

let activeView;
async function openView() {
  const [name, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  const key = Object.hasOwn(routes, name) ? name : 'base';
  const route = routes[key];
  const root = document.createElement('section');
  root.setAttribute('aria-labelledby', 'page-title');
  const view = document.querySelector('#view');
  activeView = root;
  view.replaceChildren(root);
  view.setAttribute('aria-busy', 'true');
  document.title = route.title + ' · Aniimo';
  document.querySelector('#page-title').textContent = route.title;
  document.querySelector('#page-description').textContent = route.description;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + key) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  try {
    const render = await route.load();
    if (root === activeView) await render(root, {productName: params.get('product') || undefined, facilityId: params.get('facility') || undefined, recipeId: params.get('recipe') || undefined, rv: params.get('rv') || undefined, targetRV:params.get('target') || undefined});
  } catch (error) {
    if (root === activeView) {
      root.textContent = 'Не удалось открыть раздел. Обнови страницу, чтобы повторить загрузку.';
      root.setAttribute('role', 'alert');
    }
    console.error('Ошибка загрузки раздела', key, error);
  } finally {
    if (root === activeView) view.setAttribute('aria-busy', 'false');
  }
}
window.addEventListener('aniimo-plan-product', ({detail}) => {
  if (typeof detail?.name !== 'string' || !detail.name.trim()) return;
  const params = new URLSearchParams({product: detail.name});
  if (detail.recipeId) params.set('recipe', detail.recipeId);
  if (detail.rv) params.set('rv', detail.rv);
  location.hash = 'progression?' + params;
});
document.querySelector('.skip').addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('#workspace').focus();
});
window.addEventListener('hashchange', () => {
  openView();
  document.querySelector('#workspace').focus({preventScroll:true});
  window.scrollTo(0, 0);
});
openView();
