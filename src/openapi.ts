// OpenAPI 3.0 规范与 Swagger UI 页面,路由挂载在 /swagger。

const jsonResp = (schema: string | object, description = '成功') => ({
  description,
  content: {
    'application/json': {
      schema: typeof schema === 'string' ? { $ref: `#/components/schemas/${schema}` } : schema,
    },
  },
})

const errResp = (description: string) => jsonResp('Error', description)

const bearer = [{ bearerAuth: [] }]

const pathId = (description = '资源 ID') => ({
  name: 'id',
  in: 'path',
  required: true,
  description,
  schema: { type: 'string' },
})

const ok = (schema: string, description = '成功') => jsonResp(schema, description)

const commonErrors = (extra: Record<string, object> = {}) => ({
  '400': errResp('参数或业务校验错误'),
  '401': errResp('未登录或登录已过期'),
  '403': errResp('无权限'),
  '404': errResp('资源不存在或无权访问'),
  ...extra,
})

const reqBody = (schema: string, required = true) => ({
  required,
  content: {
    'application/json': {
      schema: { $ref: `#/components/schemas/${schema}` },
    },
  },
})

export const openapiSpec = {
  openapi: '3.0.3',
  info: {
    title: '知到 API',
    version: '1.0.0',
    description:
      '知到(zhidao)无服务器后端接口文档。除登录/注册外,所有接口均需在请求头携带 `Authorization: Bearer <token>`。\n\n' +
      '时间格式:`YYYY-MM-DD` 或 `YYYY-MM-DD HH:MM` / `YYYY-MM-DDTHH:MM`;响应中的时间字段为 RFC3339 `+08:00` 格式。',
  },
  tags: [
    { name: '认证', description: '注册、登录与个人信息' },
    { name: '目标', description: '目标的增删改查与完成/重开' },
    { name: '成员', description: '目标成员管理' },
    { name: '阶段', description: '阶段管理与排序' },
    { name: '事项', description: '事项(含循环事项)管理与排序' },
    { name: '视图', description: '今日 / 日历 / 团队视图' },
    { name: '回顾', description: '周回顾视图' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: '登录/注册接口返回的 token,直接填入即可(无需 Bearer 前缀)',
      },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description: '错误码',
            example: 'bad_request',
          },
          message: {
            type: 'string',
            description: '错误提示',
            example: '请求参数格式不正确',
          },
        },
        required: ['code', 'message'],
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', example: '0f6b2c8e-1a2b-4c3d-9e8f-1234567890ab' },
          nickname: { type: 'string', example: '小明' },
          email: { type: 'string', example: 'user@example.com' },
          createdAt: { type: 'string', description: '创建时间(RFC3339 +08:00)' },
        },
        required: ['id', 'nickname', 'email', 'createdAt'],
      },
      Progress: {
        type: 'object',
        properties: {
          done: { type: 'integer', example: 1 },
          total: { type: 'integer', example: 3 },
        },
        required: ['done', 'total'],
      },
      Recurrence: {
        type: 'object',
        properties: {
          freq: { type: 'string', enum: ['', 'daily', 'weekly', 'monthly'], description: '循环频率,空字符串表示非循环' },
          weekdays: {
            type: 'array',
            items: { type: 'integer', minimum: 1, maximum: 7 },
            description: '每周循环的星期几(1=周一…7=周日),已升序去重',
          },
          day: { type: 'integer', description: '每月循环的日期(1-31)' },
          endDate: { type: 'string', description: '循环结束日期 YYYY-MM-DD,空字符串表示不限制' },
        },
        required: ['freq', 'weekdays', 'day', 'endDate'],
      },
      Stage: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          goalId: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          startDate: { type: 'string', description: '开始时间,YYYY-MM-DD 或 YYYY-MM-DDTHH:MM' },
          dueDate: { type: 'string', description: '结束时间,YYYY-MM-DD 或 YYYY-MM-DDTHH:MM' },
          status: { type: 'string', enum: ['active', 'completed'], description: '由阶段内事项决定:事项全部完成时为 completed' },
          sortOrder: { type: 'integer', description: '手动排序值,0 表示未排序(回退到默认排序规则),>0 时数字越小越靠前' },
          createdAt: { type: 'string' },
          completedAt: { type: 'string', description: '完成时间,未完成时为空字符串' },
          progress: { $ref: '#/components/schemas/Progress', description: '阶段内已完成事项数与事项总数' },
          taskCount: { type: 'integer' },
        },
        required: [
          'id',
          'goalId',
          'title',
          'description',
          'startDate',
          'dueDate',
          'status',
          'sortOrder',
          'createdAt',
          'completedAt',
          'progress',
          'taskCount',
        ],
      },
      TaskItem: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          key: { type: 'string', description: '事项实例唯一键:`id:occurDate`' },
          goalId: { type: 'string', description: '所属目标 ID,独立事项为空字符串' },
          goalTitle: { type: 'string' },
          stageId: { type: 'string' },
          stageTitle: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          assigneeId: { type: 'string' },
          assigneeName: { type: 'string' },
          startDate: { type: 'string' },
          dueDate: { type: 'string' },
          isRecurring: { type: 'boolean' },
          important: { type: 'boolean', description: '是否重要,决定四象限' },
          urgent: { type: 'boolean', description: '是否紧急,决定四象限' },
          quadrant: {
            type: 'string',
            enum: ['q1', 'q2', 'q3', 'q4'],
            description: '由 important/urgent 推导的四象限,只读',
          },
          recurrence: { $ref: '#/components/schemas/Recurrence' },
          status: {
            type: 'string',
            enum: ['pending', 'doing', 'done', 'ended'],
            description: 'pending 待跟进 / doing 跟进中 / done 已完成 / ended 循环已结束',
          },
          sortOrder: { type: 'integer', description: '手动排序值,0 表示未排序(回退到默认排序规则),>0 时数字越小越靠前' },
          completed: { type: 'boolean' },
          overdue: { type: 'boolean' },
          completedAt: { type: 'string' },
          completedBy: { type: 'string' },
          completedByName: { type: 'string' },
          occurDate: { type: 'string', description: '当期发生日期/时间' },
          createdAt: { type: 'string' },
        },
        required: [
          'id',
          'key',
          'goalId',
          'goalTitle',
          'stageId',
          'stageTitle',
          'title',
          'description',
          'assigneeId',
          'assigneeName',
          'startDate',
          'dueDate',
          'isRecurring',
          'important',
          'urgent',
          'quadrant',
          'recurrence',
          'status',
          'sortOrder',
          'completed',
          'overdue',
          'completedAt',
          'completedBy',
          'completedByName',
          'occurDate',
          'createdAt',
        ],
      },
      Goal: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          dueDate: { type: 'string', description: '达成时间 YYYY-MM-DD,可为空字符串' },
          status: { type: 'string', enum: ['active', 'completed'], description: '由全部阶段与直接事项决定:都已达成时为 completed' },
          creatorId: { type: 'string' },
          createdAt: { type: 'string' },
          completedAt: { type: 'string' },
          shared: { type: 'boolean', description: '成员数 >= 2 时为 true' },
          members: { type: 'array', items: { $ref: '#/components/schemas/User' } },
          stages: { type: 'array', items: { $ref: '#/components/schemas/Stage' } },
          progress: { $ref: '#/components/schemas/Progress', description: '已完成阶段数 + 已完成直接事项数 / 阶段数 + 直接事项总数' },
          taskCount: { type: 'integer' },
          tasks: { type: 'array', items: { $ref: '#/components/schemas/TaskItem' } },
        },
        required: [
          'id',
          'title',
          'description',
          'dueDate',
          'status',
          'creatorId',
          'createdAt',
          'completedAt',
          'shared',
          'members',
          'stages',
          'progress',
          'taskCount',
          'tasks',
        ],
      },
      AuthResp: {
        type: 'object',
        properties: {
          token: { type: 'string', description: '访问令牌,有效期 30 天' },
          user: { $ref: '#/components/schemas/User' },
        },
        required: ['token', 'user'],
      },
      UserResp: {
        type: 'object',
        properties: { user: { $ref: '#/components/schemas/User' } },
        required: ['user'],
      },
      GoalListResp: {
        type: 'object',
        properties: {
          goals: { type: 'array', items: { $ref: '#/components/schemas/Goal' } },
        },
        required: ['goals'],
      },
      GoalResp: {
        type: 'object',
        properties: { goal: { $ref: '#/components/schemas/Goal' } },
        required: ['goal'],
      },
      StageResp: {
        type: 'object',
        properties: { stage: { $ref: '#/components/schemas/Stage' } },
        required: ['stage'],
      },
      TaskResp: {
        type: 'object',
        properties: { task: { $ref: '#/components/schemas/TaskItem' } },
        required: ['task'],
      },
      OkResp: {
        type: 'object',
        properties: { message: { type: 'string', example: '已删除' } },
        required: ['message'],
      },
      TodayResp: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '今天日期 YYYY-MM-DD' },
          overdue: { type: 'array', items: { $ref: '#/components/schemas/TaskItem' } },
          today: { type: 'array', items: { $ref: '#/components/schemas/TaskItem' } },
          unplanned: {
            type: 'array',
            items: { $ref: '#/components/schemas/TaskItem' },
            description: '未计划池:截止未到、未设开始时间的未完成事项',
          },
          completed: { type: 'array', items: { $ref: '#/components/schemas/TaskItem' } },
        },
        required: ['date', 'overdue', 'today', 'unplanned', 'completed'],
      },
      CalendarResp: {
        type: 'object',
        properties: {
          items: { type: 'array', items: { $ref: '#/components/schemas/TaskItem' } },
        },
        required: ['items'],
      },
      TeamResp: {
        type: 'object',
        properties: {
          assigned: { type: 'array', items: { $ref: '#/components/schemas/TaskItem' } },
          sharedGoals: { type: 'array', items: { $ref: '#/components/schemas/Goal' } },
        },
        required: ['assigned', 'sharedGoals'],
      },
      ReviewGoal: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          dueDate: { type: 'string', description: '达成时间 YYYY-MM-DD,可为空字符串' },
          status: { type: 'string', enum: ['active', 'completed'] },
          progress: { $ref: '#/components/schemas/Progress' },
        },
        required: ['id', 'title', 'dueDate', 'status', 'progress'],
      },
      ReviewWeekResp: {
        type: 'object',
        properties: {
          start: { type: 'string', description: '周起始(周一)日期 YYYY-MM-DD' },
          end: { type: 'string', description: '周结束(周日)日期 YYYY-MM-DD' },
          completed: {
            type: 'array',
            items: { $ref: '#/components/schemas/TaskItem' },
            description: '该周内完成的事项(含循环事项的各期完成记录)',
          },
          overdue: {
            type: 'array',
            items: { $ref: '#/components/schemas/TaskItem' },
            description: '截至今天仍未完成且已过结束时间、由我负责的事项',
          },
          goals: { type: 'array', items: { $ref: '#/components/schemas/ReviewGoal' } },
        },
        required: ['start', 'end', 'completed', 'overdue', 'goals'],
      },
      // ---- 请求体 ----
      RegisterReq: {
        type: 'object',
        properties: {
          nickname: { type: 'string', minLength: 2, maxLength: 20, example: '小明' },
          email: { type: 'string', format: 'email', example: 'user@example.com' },
          password: {
            type: 'string',
            minLength: 8,
            maxLength: 32,
            description: '8-32 位,且同时包含字母和数字',
            example: 'Test1234',
          },
        },
        required: ['nickname', 'email', 'password'],
      },
      LoginReq: {
        type: 'object',
        properties: {
          email: { type: 'string', example: 'user@example.com' },
          password: { type: 'string', example: 'Test1234' },
        },
        required: ['email', 'password'],
      },
      UpdateMeReq: {
        type: 'object',
        properties: {
          nickname: { type: 'string', minLength: 2, maxLength: 20, example: '小明' },
        },
        required: ['nickname'],
      },
      CreateGoalReq: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 50, example: '学完 Go 语言' },
          description: { type: 'string', maxLength: 500 },
          dueDate: { type: 'string', description: '达成时间 YYYY-MM-DD,不能早于今天,可为空' },
        },
        required: ['title'],
      },
      UpdateGoalReq: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 50 },
          description: { type: 'string', maxLength: 500 },
          dueDate: { type: 'string', description: '达成时间 YYYY-MM-DD,不能早于今天及阶段时间' },
        },
        required: ['title'],
      },
      AddMemberReq: {
        type: 'object',
        properties: {
          email: { type: 'string', format: 'email', description: '已注册用户的邮箱' },
        },
        required: ['email'],
      },
      CreateStageReq: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 50 },
          description: { type: 'string', maxLength: 500 },
          startDate: { type: 'string', description: '开始时间 YYYY-MM-DD[ HH:MM],可为空' },
          dueDate: { type: 'string', description: '结束时间 YYYY-MM-DD[ HH:MM],可为空' },
        },
        required: ['title'],
      },
      UpdateStageReq: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 50 },
          description: { type: 'string', maxLength: 500 },
          startDate: { type: 'string' },
          dueDate: { type: 'string' },
        },
        required: ['title'],
      },
      ReorderReq: {
        type: 'object',
        properties: {
          ids: {
            type: 'array',
            items: { type: 'string' },
            description: '按目标顺序排列的全部 ID;必须恰好覆盖当前范围内的全部资源',
          },
        },
        required: ['ids'],
      },
      RecurrenceInput: {
        type: 'object',
        properties: {
          freq: { type: 'string', enum: ['daily', 'weekly', 'monthly'], description: '循环频率' },
          weekdays: {
            type: 'array',
            items: { type: 'integer', minimum: 1, maximum: 7 },
            description: '每周循环必填,1=周一…7=周日',
          },
          day: { type: 'integer', minimum: 1, maximum: 31, description: '每月循环必填' },
          endDate: { type: 'string', description: '循环结束日期 YYYY-MM-DD,可为空' },
        },
        required: ['freq'],
      },
      CreateTaskReq: {
        type: 'object',
        properties: {
          goalId: { type: 'string', description: '所属目标 ID,与 stageId 都不传时为独立事项' },
          stageId: { type: 'string', description: '所属阶段 ID' },
          title: { type: 'string', minLength: 1, maxLength: 80 },
          description: { type: 'string', maxLength: 300 },
          assigneeId: { type: 'string', description: '负责人 ID,默认为自己;必须是目标成员' },
          startDate: { type: 'string', description: '开始时间 YYYY-MM-DD[ HH:MM],可为空' },
          dueDate: { type: 'string', description: '结束时间 YYYY-MM-DD[ HH:MM],必填;循环事项不能带时分' },
          isRecurring: { type: 'boolean', description: '是否循环事项' },
          important: { type: 'boolean', description: '是否重要,缺省 true' },
          urgent: { type: 'boolean', description: '是否紧急,缺省 false' },
          recurrence: { $ref: '#/components/schemas/RecurrenceInput' },
        },
        required: ['title', 'dueDate'],
      },
      UpdateTaskReq: {
        type: 'object',
        properties: {
          goalId: { type: 'string' },
          stageId: { type: 'string' },
          title: { type: 'string', minLength: 1, maxLength: 80 },
          description: { type: 'string', maxLength: 300 },
          assigneeId: { type: 'string' },
          startDate: { type: 'string' },
          dueDate: { type: 'string' },
          isRecurring: { type: 'boolean' },
          important: { type: 'boolean', description: '是否重要,缺省 true' },
          urgent: { type: 'boolean', description: '是否紧急,缺省 false' },
          recurrence: { $ref: '#/components/schemas/RecurrenceInput' },
        },
        required: ['title', 'dueDate'],
      },
    },
  },
  paths: {
    '/api/auth/register': {
      post: {
        tags: ['认证'],
        summary: '注册',
        description: '注册新用户并返回 token(有效期 30 天)。无需鉴权。',
        requestBody: reqBody('RegisterReq'),
        responses: {
          '200': ok('AuthResp'),
          '400': errResp('参数校验错误'),
          '409': errResp('该邮箱已注册'),
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['认证'],
        summary: '登录',
        description: '使用邮箱和密码登录,返回 token。无需鉴权。',
        requestBody: reqBody('LoginReq'),
        responses: {
          '200': ok('AuthResp'),
          '400': errResp('邮箱或密码错误'),
        },
      },
    },
    '/api/me': {
      get: {
        tags: ['认证'],
        summary: '获取当前用户信息',
        security: bearer,
        responses: { '200': ok('UserResp'), '401': errResp('未登录或登录已过期') },
      },
      put: {
        tags: ['认证'],
        summary: '修改当前用户昵称',
        security: bearer,
        requestBody: reqBody('UpdateMeReq'),
        responses: { '200': ok('UserResp'), ...commonErrors() },
      },
    },
    '/api/goals': {
      get: {
        tags: ['目标'],
        summary: '目标列表',
        description: '返回当前用户可见的全部目标(含阶段、成员、事项及进度)。',
        security: bearer,
        responses: { '200': ok('GoalListResp'), '401': errResp('未登录或登录已过期') },
      },
      post: {
        tags: ['目标'],
        summary: '创建目标',
        security: bearer,
        requestBody: reqBody('CreateGoalReq'),
        responses: { '200': ok('GoalResp'), ...commonErrors() },
      },
    },
    '/api/goals/{id}': {
      get: {
        tags: ['目标'],
        summary: '目标详情',
        security: bearer,
        parameters: [pathId('目标 ID')],
        responses: { '200': ok('GoalResp'), ...commonErrors() },
      },
      put: {
        tags: ['目标'],
        summary: '更新目标',
        security: bearer,
        parameters: [pathId('目标 ID')],
        requestBody: reqBody('UpdateGoalReq'),
        responses: { '200': ok('GoalResp'), ...commonErrors() },
      },
      delete: {
        tags: ['目标'],
        summary: '删除目标(仅创建者)',
        security: bearer,
        parameters: [pathId('目标 ID')],
        responses: { '200': ok('OkResp'), ...commonErrors() },
      },
    },
    '/api/goals/{id}/members': {
      post: {
        tags: ['成员'],
        summary: '添加目标成员(仅创建者)',
        security: bearer,
        parameters: [pathId('目标 ID')],
        requestBody: reqBody('AddMemberReq'),
        responses: { '200': ok('UserResp'), ...commonErrors({ '409': errResp('该成员已在目标中') }) },
      },
    },
    '/api/goals/{id}/members/{userId}': {
      delete: {
        tags: ['成员'],
        summary: '移除目标成员(仅创建者)',
        description: '成员存在待完成事项时需通过 `transferTo` 指定接收人,移除时自动转移待完成事项。',
        security: bearer,
        parameters: [
          pathId('目标 ID'),
          {
            name: 'userId',
            in: 'path',
            required: true,
            description: '被移除成员的用户 ID',
            schema: { type: 'string' },
          },
          {
            name: 'transferTo',
            in: 'query',
            required: false,
            description: '待完成事项接收人 ID(仅成员有待完成事项时必填)',
            schema: { type: 'string' },
          },
        ],
        responses: { '200': ok('OkResp'), ...commonErrors() },
      },
    },
    '/api/goals/{id}/stages': {
      post: {
        tags: ['阶段'],
        summary: '在目标下创建阶段',
        security: bearer,
        parameters: [pathId('目标 ID')],
        requestBody: reqBody('CreateStageReq'),
        responses: { '200': ok('StageResp'), ...commonErrors() },
      },
    },
    '/api/goals/{id}/stages/reorder': {
      post: {
        tags: ['阶段'],
        summary: '重排阶段顺序',
        description:
          '按 `ids` 数组顺序为该目标的全部阶段赋排序值 1..N;`ids` 必须恰好覆盖目标下全部阶段,顺序即执行顺序。',
        security: bearer,
        parameters: [pathId('目标 ID')],
        requestBody: reqBody('ReorderReq'),
        responses: { '200': ok('OkResp'), ...commonErrors() },
      },
    },
    '/api/stages/{id}': {
      put: {
        tags: ['阶段'],
        summary: '更新阶段',
        security: bearer,
        parameters: [pathId('阶段 ID')],
        requestBody: reqBody('UpdateStageReq'),
        responses: { '200': ok('StageResp'), ...commonErrors() },
      },
      delete: {
        tags: ['阶段'],
        summary: '删除阶段',
        security: bearer,
        parameters: [pathId('阶段 ID')],
        responses: { '200': ok('OkResp'), ...commonErrors() },
      },
    },
    '/api/tasks': {
      post: {
        tags: ['事项'],
        summary: '创建事项',
        description: '支持目标事项、阶段事项、独立事项以及循环事项(daily/weekly/monthly)。',
        security: bearer,
        requestBody: reqBody('CreateTaskReq'),
        responses: { '200': ok('TaskResp'), ...commonErrors() },
      },
    },
    '/api/tasks/{id}': {
      put: {
        tags: ['事项'],
        summary: '更新事项',
        security: bearer,
        parameters: [pathId('事项 ID')],
        requestBody: reqBody('UpdateTaskReq'),
        responses: { '200': ok('TaskResp'), ...commonErrors() },
      },
      delete: {
        tags: ['事项'],
        summary: '删除事项',
        security: bearer,
        parameters: [pathId('事项 ID')],
        responses: { '200': ok('OkResp'), ...commonErrors() },
      },
    },
    '/api/tasks/reorder': {
      post: {
        tags: ['事项'],
        summary: '重排事项顺序',
        description:
          '按 `ids` 数组顺序为同一范围内(同目标同阶段,或同负责人的独立事项)的事项赋排序值 1..N;`ids` 必须恰好覆盖该范围内的全部事项。',
        security: bearer,
        requestBody: reqBody('ReorderReq'),
        responses: { '200': ok('OkResp'), ...commonErrors() },
      },
    },
    '/api/tasks/{id}/start': {
      post: {
        tags: ['事项'],
        summary: '开始跟进',
        description: '待跟进(pending)→跟进中(doing);已完成或已结束的事项不可修改状态。',
        security: bearer,
        parameters: [pathId('事项 ID')],
        responses: { '200': ok('TaskResp'), ...commonErrors() },
      },
    },
    '/api/tasks/{id}/complete': {
      post: {
        tags: ['事项'],
        summary: '完成事项',
        description:
          '仅跟进中(doing)可完成,不能从待跟进直接完成;非循环事项标记为 done,循环事项记录当期完成并推进到下一期(新一期回到 pending)。',
        security: bearer,
        parameters: [pathId('事项 ID')],
        responses: { '200': ok('TaskResp'), ...commonErrors() },
      },
    },
    '/api/tasks/{id}/end-loop': {
      post: {
        tags: ['事项'],
        summary: '结束循环',
        description: '仅循环事项可调用,结束后状态变为 ended 且不可再完成。',
        security: bearer,
        parameters: [pathId('事项 ID')],
        responses: { '200': ok('TaskResp'), ...commonErrors() },
      },
    },
    '/api/today': {
      get: {
        tags: ['视图'],
        summary: '今日视图',
        description: '返回今日待办、逾期事项与今日已完成事项。`scope=all` 查看全部(含他人负责的事项),默认 `mine` 仅自己负责的。',
        security: bearer,
        parameters: [
          {
            name: 'scope',
            in: 'query',
            required: false,
            schema: { type: 'string', enum: ['mine', 'all'], default: 'mine' },
          },
        ],
        responses: { '200': ok('TodayResp'), '401': errResp('未登录或登录已过期') },
      },
    },
    '/api/calendar': {
      get: {
        tags: ['视图'],
        summary: '日历视图',
        description: '范围最大 62 天(实际限制为 70 天跨度校验),默认当月。',
        security: bearer,
        parameters: [
          {
            name: 'start',
            in: 'query',
            required: false,
            description: '开始日期 YYYY-MM-DD,与 end 同时省略时默认当月',
            schema: { type: 'string' },
          },
          {
            name: 'end',
            in: 'query',
            required: false,
            description: '结束日期 YYYY-MM-DD',
            schema: { type: 'string' },
          },
        ],
        responses: { '200': ok('CalendarResp'), ...commonErrors() },
      },
    },
    '/api/team': {
      get: {
        tags: ['视图'],
        summary: '团队视图',
        description: '返回指派给当前用户的待完成事项,以及当前用户参与的共享目标。',
        security: bearer,
        responses: { '200': ok('TeamResp'), '401': errResp('未登录或登录已过期') },
      },
    },
    '/api/reviews/week': {
      get: {
        tags: ['回顾'],
        summary: '周回顾',
        description:
          '返回某一周(周一至周日)的回顾:本周完成的事项、仍逾期的事项、进行中的目标。`start` 缺省时为本周;传入任意日期时归到其所在周的周一。',
        security: bearer,
        parameters: [
          {
            name: 'start',
            in: 'query',
            required: false,
            description: '周内任意日期 YYYY-MM-DD,缺省为本周',
            schema: { type: 'string' },
          },
        ],
        responses: { '200': ok('ReviewWeekResp'), ...commonErrors() },
      },
    },
  },
}

export const swaggerHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>知到 API - Swagger UI</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css" />
  <style>
    body { margin: 0; background: #fafafa; }
    .swagger-ui .topbar { display: none; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js" crossorigin></script>
  <script>
    window.onload = function () {
      window.ui = SwaggerUIBundle({
        url: '/swagger/openapi.json',
        dom_id: '#swagger-ui',
        deepLinking: true,
        persistAuthorization: true,
        docExpansion: 'list',
        defaultModelsExpandDepth: -1,
        tryItOutEnabled: true,
        displayRequestDuration: true,
        filter: true,
      });
    };
  </script>
</body>
</html>`
