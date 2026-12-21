-- Snacks pickers: show which pane has the keyboard, and keep fast <A-w> presses in the picker.
--   The active pane keeps the theme's float background and gets a bright border; the others
--   are darker. This matches the winter dashboard.
local M = {}

local DARKEN = 0.66
local FOCUS = '#38b0f5'
local PANES = { input = 'SnacksPickerInput', list = 'SnacksPickerList', preview = 'SnacksPickerPreview' }

local function darker(color)
  local function channel(shift)
    return math.floor(bit.band(bit.rshift(color, shift), 0xff) * DARKEN + 0.5)
  end
  return channel(16) * 0x10000 + channel(8) * 0x100 + channel(0)
end

-- The theme's float colors. Asked from inside a picker, Neovim answers with the picker's own
-- remapped ones, so ask from an ordinary window.
local function theme_float()
  local function read() return vim.api.nvim_get_hl(0, { name = 'NormalFloat', link = false }) end
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if vim.api.nvim_win_get_config(win).relative == '' and vim.wo[win].winhighlight == '' then
      return vim.api.nvim_win_call(win, read)
    end
  end
  return M.float or read()
end

-- The pickers map each pane to groups of its own, so recoloring those is enough.
local function paint(current)
  local normal = theme_float()
  M.float = normal
  local function frame(group, lit)
    local focus = { fg = FOCUS, bold = true }
    vim.api.nvim_set_hl(0, group .. 'Border', lit and focus or { link = 'SnacksPickerBorder' })
    vim.api.nvim_set_hl(0, group .. 'Title', lit and focus or { link = 'SnacksPickerTitle' })
  end
  for pane, group in pairs(PANES) do
    local lit = not current or pane == current
    local bg = normal.bg and not lit and darker(normal.bg) or normal.bg
    vim.api.nvim_set_hl(0, group, { fg = normal.fg, bg = bg })
    frame(group, pane == current)
  end
  -- The input and the list share the box they are in.
  frame('SnacksPickerBox', current == 'input' or current == 'list')
end

-- Pressed quickly, <A-w><A-w> is a global mapping that deletes a buffer, and Neovim prefers
-- the longer mapping over the picker's <A-w>. Take each key by itself.
local function keep_cycling(buf)
  local prefix = vim.keycode('<A-w>')
  local cycle = vim.fn.maparg('<A-w>', 'n', false, true)
  if cycle.buffer ~= 1 or not cycle.callback or vim.b[buf].picker_focus_keys then return end
  vim.b[buf].picker_focus_keys = true
  for _, map in ipairs(vim.api.nvim_get_keymap('n')) do
    if #map.lhsraw > #prefix and vim.startswith(map.lhsraw, prefix) then
      vim.keymap.set('n', map.lhs, function()
        cycle.callback()
        vim.api.nvim_feedkeys(map.lhsraw:sub(#prefix + 1), 'im', false)
      end, { buffer = buf, silent = true, desc = 'Next picker pane' })
    end
  end
  -- Neovim looks at the latest mapping first, and stops there for one with nowait. So the
  -- picker's own has to come after the longer ones, or it waits for 'timeoutlen'.
  vim.keymap.del('n', '<A-w>', { buffer = buf })
  vim.keymap.set('n', '<A-w>', cycle.callback, { buffer = buf, nowait = true, silent = true, desc = cycle.desc })
end

local function update()
  if not package.loaded['snacks.picker'] and not rawget(_G, 'Snacks') then return end
  local current
  for _, picker in ipairs(Snacks.picker.get()) do
    current = current or picker:current_win()
  end
  if current or M.painted then
    paint(current)
    M.painted = current ~= nil
    -- A window that remaps groups keeps the colors it looked up before. Setting the option
    -- again makes it look them up anew; after the picker's own handlers, which set it too.
    vim.schedule(function()
      for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
        local map = vim.wo[win].winhighlight
        if map:find('SnacksPicker') then
          vim.wo[win].winhighlight = ''
          vim.wo[win].winhighlight = map
        end
      end
    end)
  end
  if current then keep_cycling(vim.api.nvim_get_current_buf()) end
end

function M.setup()
  vim.api.nvim_create_autocmd({ 'WinEnter', 'ColorScheme' }, {
    group = vim.api.nvim_create_augroup('PickerFocus', { clear = true }),
    callback = update,
  })
end

return M
