import {test,expect} from '@playwright/test';

test('регистрация, приглашение, синхронизация, бюджет, фильтры, сравнение и мобильная навигация',async({browser,page,baseURL})=>{
  const setup=process.env.ONA_TEST_SETUP;
  if(!setup) throw new Error('Для пустого тестового Compose-проекта укажите ONA_TEST_SETUP');
  await page.goto('/');
  await page.getByLabel('Имя',{exact:true}).fill('Анна');
  await page.getByLabel('Логин',{exact:true}).fill('anna-test');
  await page.getByLabel('Пароль',{exact:true}).fill('test-password-only');
  await page.getByLabel('Код первоначальной настройки').fill(setup);
  await page.getByRole('button',{name:'Создать аккаунт'}).click();
  await expect(page.getByRole('heading',{name:'Куда поедем дальше?'})).toBeVisible();

  await page.getByRole('link',{name:'Настройки',exact:true}).click();
  await page.getByRole('button',{name:'Создать приглашение'}).click();
  await expect(page.getByLabel('Ссылка-приглашение')).toBeVisible();
  const url=await page.getByLabel('Ссылка-приглашение').inputValue();
  const context=await browser.newContext({baseURL,serviceWorkers:'block'});
  const partner=await context.newPage();
  await partner.goto(url);
  await partner.getByLabel('Имя',{exact:true}).fill('Иван');
  await partner.getByLabel('Логин',{exact:true}).fill('ivan-test');
  await partner.getByLabel('Пароль',{exact:true}).fill('test-password-only');
  const websocket=partner.waitForEvent('websocket',{timeout:10000});
  await partner.getByRole('button',{name:'Создать аккаунт'}).click();
  await expect(partner.getByRole('heading',{name:'Куда поедем дальше?'})).toBeVisible();
  await websocket;
  await expect.poll(async()=> (await partner.request.get('/api/v1/users/me')).status()).toBe(200);

  await page.goto('/');
  await page.getByRole('link',{name:'Добавить направление',exact:true}).first().click();
  await page.getByLabel('Название',{exact:true}).fill('Киото');
  await page.getByLabel('Страна',{exact:true}).fill('Япония');
  await page.getByRole('textbox',{name:'Краткое описание',exact:true}).fill('Прогулки в Киото');
  await page.getByText('Бюджет поездки',{exact:true}).click();
  await page.getByRole('button',{name:'Добавить строку',exact:true}).filter({visible:true}).click();
  await page.getByRole('combobox',{name:'Категория',exact:true}).selectOption('stay');
  await page.getByLabel('Минимум',{exact:true}).fill('10000');
  await page.getByLabel('Максимум',{exact:true}).fill('14000');
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(page.getByRole('heading',{name:'Киото',exact:true})).toBeVisible();
  await expect(partner.getByRole('heading',{name:'Киото',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Бюджет',exact:true}).click();
  await expect(page.getByText(/12\s000\s₽/).first()).toBeVisible();

  await page.getByRole('link',{name:'Редактировать',exact:true}).click();
  await page.getByRole('textbox',{name:'Краткое описание',exact:true}).fill('Храмы и сады Киото');
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(partner.getByText('Храмы и сады Киото')).toBeVisible();
  await page.goto('/destinations/new');
  await page.getByLabel('Название',{exact:true}).fill('Мадейра');
  await page.getByRole('button',{name:'Сохранить направление'}).click();
  await expect(page.getByRole('heading',{name:'Мадейра',exact:true})).toBeVisible();

  const search=partner.getByRole('searchbox',{name:'Поиск направлений'});
  await search.fill('япония');
  await expect(partner.getByRole('heading',{name:'Киото',exact:true})).toBeVisible();
  await expect(partner.getByRole('heading',{name:'Мадейра',exact:true})).toHaveCount(0);
  await search.clear();
  await partner.getByRole('checkbox',{name:'Сравнить Киото'}).check();
  await partner.getByRole('checkbox',{name:'Сравнить Мадейра'}).check();
  await partner.getByRole('link',{name:/Сравнение/}).click();
  await expect(partner.getByRole('heading',{name:'Сравнение направлений'})).toBeVisible();
  await expect(partner.getByRole('heading',{name:'Мадейра',exact:true})).toBeVisible();

  for(const width of [390,360,768]){
    await partner.setViewportSize({width,height:820});
    await partner.goto('/');
    await expect(partner.getByRole('navigation',{name:'Мобильная навигация'})).toBeVisible();
    await expect.poll(()=>partner.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await partner.route('**/api/v1/destinations?**',route=>route.fulfill({status:503,json:{error:'Временная ошибка проверки'}}));
  await partner.reload();
  await expect(partner.getByRole('alert')).toContainText('Временная ошибка проверки');

  await page.goto('/settings');
  await page.getByRole('button',{name:'Выйти из аккаунта'}).click();
  await page.getByLabel('Логин или почта').fill('anna-test');
  await page.getByLabel('Пароль',{exact:true}).fill('test-password-only');
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Куда поедем дальше?'})).toBeVisible();
  await context.close();
});
