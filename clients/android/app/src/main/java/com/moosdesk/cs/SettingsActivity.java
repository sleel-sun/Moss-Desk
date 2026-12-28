package com.moosdesk.cs;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * 服务器设置页：首次启动作为「欢迎/确认配置」页，也可从主界面随时打开修改服务器地址。
 */
public class SettingsActivity extends Activity {
    public static final String EXTRA_FIRST_RUN = "first_run";
    public static final String EXTRA_URL = "server_url";

    private EditText urlInput;
    private TextView errorView;
    private TextView previewView;
    private boolean firstRun;

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private int color(int res) {
        return getResources().getColor(res, getTheme());
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        firstRun = getIntent() != null && getIntent().getBooleanExtra(EXTRA_FIRST_RUN, false);
        buildUi();
    }

    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(color(R.color.bg));
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(22), dp(10), dp(22), dp(30));
        scroll.addView(col, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // 顶栏：取消
        TextView cancel = new TextView(this);
        cancel.setText(firstRun ? "稍后设置" : "取消");
        cancel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        cancel.setTextColor(color(R.color.muted));
        cancel.setPadding(dp(4), dp(10), dp(12), dp(10));
        cancel.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });
        col.addView(cancel, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // 标题
        TextView title = new TextView(this);
        title.setText(firstRun ? "欢迎使用 Moss Desk 客服" : "服务器设置");
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 25);
        title.setTextColor(color(R.color.ink));
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setLetterSpacing(0.01f);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        titleLp.topMargin = dp(6);
        col.addView(title, titleLp);

        TextView intro = new TextView(this);
        intro.setText(firstRun
                ? "客户端以 WebView 载入你的客服工作台。默认使用官方站点，直接点「保存并进入」即可；如果你自托管了 Moss Desk，可在这里改成自己的地址，之后随时能改。"
                : "客户端通过 WebView 载入你的客服工作台站点。修改后会立即重新加载页面，登录状态保留（同一站点）。");
        intro.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        intro.setTextColor(color(R.color.muted));
        intro.setLineSpacing(0, 1.35f);
        LinearLayout.LayoutParams introLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        introLp.topMargin = dp(8);
        col.addView(intro, introLp);

        // 地址卡片
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackgroundResource(R.drawable.bg_card);
        card.setPadding(dp(18), dp(16), dp(18), dp(16));
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cardLp.topMargin = dp(18);
        col.addView(card, cardLp);

        LinearLayout labelRow = new LinearLayout(this);
        labelRow.setOrientation(LinearLayout.HORIZONTAL);
        labelRow.setGravity(Gravity.CENTER_VERTICAL);
        TextView label = new TextView(this);
        label.setText("服务器地址");
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        label.setTextColor(color(R.color.muted));
        labelRow.addView(label, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView fillDefault = new TextView(this);
        fillDefault.setText("填入默认地址");
        fillDefault.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        fillDefault.setTextColor(color(R.color.brand));
        fillDefault.setPadding(dp(8), dp(4), dp(0), dp(4));
        fillDefault.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                urlInput.setText(ServerConfig.defaultUrl(SettingsActivity.this));
                urlInput.setSelection(urlInput.getText().length());
                errorView.setVisibility(View.GONE);
            }
        });
        labelRow.addView(fillDefault, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        card.addView(labelRow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        urlInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        urlInput.setTextColor(color(R.color.ink));
        urlInput.setHintTextColor(color(R.color.muted));
        urlInput.setHint(ServerConfig.defaultUrl(this));
        urlInput.setBackgroundResource(R.drawable.bg_input);
        urlInput.setPadding(dp(14), dp(12), dp(14), dp(12));
        urlInput.setImeOptions(EditorInfo.IME_ACTION_DONE);
        urlInput.setText(ServerConfig.load(this));
        urlInput.setSelection(urlInput.getText().length());
        urlInput.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            @Override
            public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                if (actionId == EditorInfo.IME_ACTION_DONE) {
                    save();
                    return true;
                }
                return false;
            }
        });
        LinearLayout.LayoutParams inputLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        inputLp.topMargin = dp(8);
        card.addView(urlInput, inputLp);

        errorView = new TextView(this);
        errorView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        errorView.setTextColor(color(R.color.danger));
        errorView.setVisibility(View.GONE);
        LinearLayout.LayoutParams errLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        errLp.topMargin = dp(6);
        card.addView(errorView, errLp);

        TextView hint = new TextView(this);
        hint.setText("支持 http:// 与 https://；可带端口与路径，例如 http://192.168.1.20:4310 。不要带 ? 查询参数或 # 片段。");
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        hint.setTextColor(color(R.color.muted));
        hint.setLineSpacing(0, 1.3f);
        LinearLayout.LayoutParams hintLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hintLp.topMargin = dp(8);
        card.addView(hint, hintLp);

        // 预览条
        LinearLayout previewBox = new LinearLayout(this);
        previewBox.setOrientation(LinearLayout.VERTICAL);
        previewBox.setBackgroundResource(R.drawable.bg_banner);
        previewBox.setPadding(dp(16), dp(12), dp(16), dp(12));
        LinearLayout.LayoutParams previewLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        previewLp.topMargin = dp(12);
        col.addView(previewBox, previewLp);

        TextView previewLabel = new TextView(this);
        previewLabel.setText("将加载");
        previewLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        previewLabel.setTextColor(color(R.color.brand_dark));
        previewBox.addView(previewLabel, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        previewView = new TextView(this);
        previewView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        previewView.setTextColor(color(R.color.ink));
        previewView.setTypeface(Typeface.DEFAULT_BOLD);
        previewView.setPadding(0, dp(3), 0, 0);
        previewView.setText(ServerConfig.load(this));
        previewBox.addView(previewView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        urlInput.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                String raw = s == null ? "" : s.toString();
                String n = ServerConfig.normalize(raw);
                if (n == null) {
                    previewView.setText("（地址格式不正确）");
                    previewView.setTextColor(color(R.color.danger));
                } else {
                    previewView.setText(n);
                    previewView.setTextColor(color(R.color.ink));
                }
                if (errorView.getVisibility() == View.VISIBLE) {
                    errorView.setVisibility(View.GONE);
                }
            }
        });

        // 主按钮
        TextView primary = makeButton(firstRun ? "保存并进入" : "保存并应用", true);
        primary.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                save();
            }
        });
        LinearLayout.LayoutParams pLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(52));
        pLp.topMargin = dp(20);
        col.addView(primary, pLp);

        // 次按钮
        TextView secondary = makeButton(firstRun ? "使用默认地址" : "取消", false);
        secondary.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (firstRun) {
                    urlInput.setText(ServerConfig.defaultUrl(SettingsActivity.this));
                    urlInput.setSelection(urlInput.getText().length());
                    save();
                } else {
                    finish();
                }
            }
        });
        LinearLayout.LayoutParams sLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50));
        sLp.topMargin = dp(10);
        col.addView(secondary, sLp);

        // 提示卡
        LinearLayout tipsBox = new LinearLayout(this);
        tipsBox.setOrientation(LinearLayout.VERTICAL);
        tipsBox.setBackgroundResource(R.drawable.bg_banner);
        tipsBox.setPadding(dp(16), dp(14), dp(16), dp(14));
        LinearLayout.LayoutParams tipsLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tipsLp.topMargin = dp(24);
        col.addView(tipsBox, tipsLp);

        TextView tipsTitle = new TextView(this);
        tipsTitle.setText("使用提示");
        tipsTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tipsTitle.setTextColor(color(R.color.brand_dark));
        tipsTitle.setTypeface(Typeface.DEFAULT_BOLD);
        tipsBox.addView(tipsTitle, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        String[] tips = new String[]{
                "• 随时改地址：点页面右边缘的齿轮把手，或长按页面顶部左侧标题栏约 0.6 秒，也可在加载失败页点「修改服务器地址」。",
                "• 下载：附件、APK 与页面内导出的 CSV 会保存到系统「下载」目录（MossDesk 子目录）；APK 下载完成后自动拉起安装。",
                "• 通知：页面请求通知权限时会弹出系统授权（Android 13+）；Web Push 在 WebView 中不可用，消息提醒通过页面内 Notification 桥发出系统通知。",
                "• 上传：支持拍照、相册与任意文件选择；支持全屏视频播放与麦克风/摄像头权限请求。"
        };
        for (String t : tips) {
            TextView tv = new TextView(this);
            tv.setText(t);
            tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            tv.setTextColor(color(R.color.ink));
            tv.setLineSpacing(0, 1.35f);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = dp(8);
            tipsBox.addView(tv, lp);
        }

        TextView footer = new TextView(this);
        footer.setText("Moss Desk 客服 · Android " + MainActivity.VERSION_NAME + " · Apache-2.0");
        footer.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        footer.setTextColor(color(R.color.muted));
        footer.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams fLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        fLp.topMargin = dp(22);
        col.addView(footer, fLp);

        setContentView(scroll);
    }

    private TextView makeButton(String text, boolean primary) {
        TextView b = new TextView(this);
        b.setText(text);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setGravity(Gravity.CENTER);
        b.setTextColor(primary ? Color.WHITE : color(R.color.brand));
        b.setBackgroundResource(primary ? R.drawable.bg_btn_primary : R.drawable.bg_btn_secondary);
        b.setClickable(true);
        b.setFocusable(true);
        b.setLetterSpacing(0.02f);
        return b;
    }

    private void save() {
        String raw = urlInput.getText() == null ? "" : urlInput.getText().toString();
        String saved = ServerConfig.save(this, raw);
        if (saved == null) {
            errorView.setText("地址格式不正确，请输入 http:// 或 https:// 开头的地址（不要带 ? 或 #）");
            errorView.setVisibility(View.VISIBLE);
            urlInput.requestFocus();
            return;
        }
        hideKeyboard();
        Intent data = new Intent();
        data.putExtra(EXTRA_URL, saved);
        setResult(RESULT_OK, data);
        finish();
    }

    private void hideKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null && urlInput != null) {
                imm.hideSoftInputFromWindow(urlInput.getWindowToken(), 0);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onBackPressed() {
        hideKeyboard();
        super.onBackPressed();
    }
}
