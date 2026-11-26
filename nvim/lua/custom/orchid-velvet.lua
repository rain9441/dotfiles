-- Orchid Velvet KDE theme (linux/kde/orchid-velvet), active only where its installer ran.
--   Terminal (WezTerm): clear the colorscheme's editor background so the terminal's
--     faceted pink->purple background shows through.
--   Neovide (can't draw images): deep plum background, slightly see-through over the
--     wallpaper with KWin blur behind it.
local M = {}

-- Replace a highlight group's background, keeping its other colors.
local function set_bg(name, bg)
  local hl = vim.api.nvim_get_hl(0, { name = name, link = false })
  hl.bg = bg
  vim.api.nvim_set_hl(0, name, hl)
end

-- Make a highlight group's background transparent, keeping its other colors.
local function clear_bg(name)
  local hl = vim.api.nvim_get_hl(0, { name = name, link = false })
  hl.bg = 'NONE'
  hl.ctermbg = nil
  vim.api.nvim_set_hl(0, name, hl)
end

local function apply_neovide()
  set_bg('Normal', '#1c0f2b')
  set_bg('NormalNC', '#1c0f2b')
  set_bg('NormalFloat', '#271640')
  set_bg('FloatBorder', '#271640')
  clear_bg('SignColumn')
  clear_bg('EndOfBuffer')
  clear_bg('LineNr')
  clear_bg('FoldColumn')
end

local function apply_terminal()
  set_bg('NormalFloat', '#24143a')
  set_bg('FloatBorder', '#24143a')
  clear_bg('Normal')
  clear_bg('NormalNC')
  clear_bg('SignColumn')
  clear_bg('EndOfBuffer')
  clear_bg('LineNr')
  clear_bg('CursorLineNr')
  clear_bg('FoldColumn')
  clear_bg('NonText')
  clear_bg('VertSplit')
  clear_bg('WinSeparator')
  clear_bg('StatusLineNC')
end

function M.setup()
  if vim.fn.has('linux') == 0 then return end
  if vim.fn.isdirectory(vim.fn.expand('~/.local/share/orchid-velvet')) == 0 then return end

  local apply
  if vim.g.neovide then
    apply = apply_neovide
  else
    apply = apply_terminal
  end

  -- Re-apply whenever a colorscheme loads, since it resets these groups.
  vim.api.nvim_create_autocmd('ColorScheme', {
    group = vim.api.nvim_create_augroup('OrchidVelvet', { clear = true }),
    callback = apply,
  })
  apply()

  if vim.g.neovide then
    vim.g.neovide_opacity = 0.88
    vim.g.neovide_normal_opacity = 0.88
    vim.g.neovide_window_blurred = true
  end
end

return M
