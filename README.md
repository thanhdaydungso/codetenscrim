# Cổng quản lý code tên Free Fire

Website Node.js thuần để đội thi đấu chọn custom, gửi/cập nhật danh sách người chơi và để BTC quản lý, nhập hàng loạt, xuất `PlayerNameOverwrite.json`.

## Chạy dự án

Yêu cầu Node.js 22 trở lên.

```powershell
npm install
$env:ADMIN_KEY="mat-khau-btc-an-toan"
npm start
```

- Trang chọn custom: `http://localhost:3000/`
- Form đội: `http://localhost:3000/custom/HV`
- Bảng BTC: `http://localhost:3000/admin`

Không dùng giá trị mặc định `change-me` khi triển khai thật.

## Cấu hình

`config.json` chứa tên website, số slot, giới hạn thành viên và màu mặc định. Bốn custom `HV`, `MP`, `XN`, `YN` được tạo tự động ở lần chạy đầu tiên; BTC có thể thêm/sửa/khóa custom trên bảng điều khiển.

## Dữ liệu Supabase

1. Mở Supabase SQL Editor, chạy toàn bộ [supabase/schema.sql](supabase/schema.sql).
2. Đặt các biến trong [.env.example](.env.example) vào cấu hình hosting: DATA_BACKEND=supabase, SUPABASE_URL, SUPABASE_SECRET_KEY và ADMIN_KEY. Chạy trên máy dùng .env.local, được Git bỏ qua. Biến môi trường hosting có ưu tiên cao nhất.
3. Chạy npm start. Lần đầu, nếu database chưa khởi tạo, server chuyển data/customs.json và data/submissions.json hiện có lên Supabase. Muốn chuyển dữ liệu đang chạy trên hosting cũ, cần dùng đúng hai file mới nhất của hosting đó trước lần khởi tạo này.
4. Những lần khởi động/deploy sau chỉ dùng dữ liệu trên Supabase, không ghi đè bằng file JSON trong repo.

Bảng scrim_state chứa custom và team/player dạng JSONB, giữ nguyên cấu trúc game và edit token. Mỗi yêu cầu đọc một snapshot. Mỗi lần ghi kiểm tra revision trong giao dịch PostgreSQL; nếu phiên khác vừa cập nhật, API trả 409 để người dùng tải lại, tránh ghi đè dữ liệu. Bảng scrim_backups giữ bản sao trước khi xóa team, migration.

Các bảng bật RLS, không cấp quyền cho anon/authenticated. Chỉ backend dùng secret key gọi RPC; không đưa secret vào frontend hoặc GitHub. Publishable key và JWKS URL chưa cần dùng vì đăng nhập BTC vẫn qua session cookie.

Khi lỗi kết nối, thiếu quyền hoặc thiếu schema, server báo lỗi và không tự quay về file JSON. DATA_BACKEND=json chỉ dành cho phát triển offline và kiểm thử; DATA_DIR chọn thư mục file như trước.

Custom đã thêm được giữ cố định, không cho xóa. Có thể khóa nhận, chỉnh sửa hoặc xóa từng team. Đã tắt reset tự động và thủ công; dữ liệu được giữ qua các ngày.

## API chính

Public: `/api/customs`, `/api/customs/:id`, `/api/submissions`, `/api/submissions/:editToken`.

Admin: đăng nhập tại `/api/admin/login`; các API còn lại dùng session cookie HttpOnly, không lưu mật khẩu ở frontend. Bảng BTC hỗ trợ thêm/sửa/khóa custom và quản lý team, import nhiều team và export theo custom hoặc toàn bộ.

## Blacklist và khóa đổi code tên

Để đổi code tên và khóa ngay, dán danh sách vào **Đổi code và khóa hàng loạt** rồi bấm **Áp dụng và khóa**. Mỗi dòng có dạng `123456789 ĐÁ PHÒNG`. Hệ thống cập nhật các custom đã có UID, thêm UID còn thiếu vào custom YN và khóa vĩnh viễn theo UID. UID mới ở YN vào đội riêng để có thể mở khóa riêng từng tài khoản. Code tên xuất trong JSON của YN và có thể được gán cho nhiều UID. Có thể mở khóa hoặc đổi thời hạn sau. Mỗi lượt áp dụng có thay đổi lưu một bản sao dữ liệu trước khi ghi.

1. Đăng nhập BTC tại `/admin`, mở menu chức năng và chọn **Blacklist**. Tìm theo UID, code tên, tên nhân vật, loại hoặc lý do vi phạm.
2. Nhập UID Free Fire, loại và lý do vi phạm. Có thể điền code tên đang dùng, tên nhân vật, ghi chú và liên kết hoặc mô tả bằng chứng. Nếu có code tên, hệ thống lưu vào custom YN. Bản ghi mới có trạng thái **Nghi vấn**.
3. Chọn **Xác minh / khóa**, đặt thời hạn hoặc giữ **Vĩnh viễn**, rồi chọn **Xác nhận khóa**. Thời hạn hiển thị theo giờ thiết bị. Khi hết hạn, hệ thống tự cho phép đổi code tên trở lại nếu UID và code tên không còn khớp với khóa nào đang áp dụng.
4. Dùng **Sửa**, **Mở khóa** hoặc **Xóa** tại từng bản ghi. Xóa bản ghi đang khóa cũng mở khóa và ghi lại thao tác. Lịch sử giữ thời điểm, UID, quản trị viên theo mật khẩu quản trị đã dùng, lý do và thời hạn, kể cả sau khi xóa bản ghi.

Có thể dán danh sách hoặc chọn tệp TXT, CSV, XLS/XLSX, tối đa 5.000 UID và 2 MB mỗi tệp. Dữ liệu TXT có thể phân cách bằng dòng, khoảng trắng, dấu phẩy hoặc chấm phẩy. CSV và mỗi trang tính dùng cột có tiêu đề `UID` hoặc cột đầu tiên. Định dạng ô Excel là **Văn bản** để giữ nguyên cả số 0 đầu và UID có nhiều chữ số. UID được lưu dưới dạng chuỗi. Hệ thống coi UID chỉ khác số 0 ở đầu là trùng và giữ bản ghi đã có. Tất cả UID nhập hàng loạt bắt đầu ở trạng thái **Nghi vấn**.

Khi có khóa đang áp dụng, backend kiểm tra UID, code tên và cặp UID/code tên đã lưu trong các custom. Nếu một thành viên bị khóa, cả yêu cầu tạo hoặc sửa đội có chứa thành viên đó bị từ chối. Các đường quản trị chỉnh sửa, xóa và nhập đội cũng kiểm tra khóa. File export vẫn giữ code tên đã lưu. API quản lý `/api/admin/blacklist` dùng phiên BTC hiện tại.

Blacklist lấy code tên theo UID từ dữ liệu đội đã lưu của custom YN. Cập nhật code ở YN sẽ hiện trong Blacklist và file JSON xuất tiếp theo. Khi khởi động, server bổ sung các code hợp lệ còn thiếu ở YN từ bản ghi khóa còn hiệu lực hoặc đang nghi vấn. Nếu một code đã từng được đồng bộ và UID vẫn có đội ở YN, server giữ code đang dùng trong đội. Trong YN, code tên do BTC gán ở trạng thái nghi vấn chỉ đọc với người chơi. Trạng thái này chưa khóa người chơi ở các custom khác. Ô **Tải đội** ở YN tìm được cả UID trong Blacklist chưa có đội. UID chưa có code tên vẫn tra cứu được và cần được bổ sung code trước khi có thể đưa vào file xuất.

### Nâng cấp dữ liệu

- Sao lưu cơ sở dữ liệu trước khi cập nhật. Với Supabase, chạy lại toàn bộ `supabase/schema.sql` trong SQL Editor trước khi triển khai server. Giao dịch migration lưu snapshot hiện có với nhãn `before-blacklist-migration` trong `scrim_backups` trước khi thêm cột Blacklist. Revision dùng chung cho dữ liệu đội và Blacklist để ngăn một lượt ghi dựa trên trạng thái cũ.
- Triển khai phiên bản server mới trên mọi instance trước khi xác minh và áp dụng khóa. Dùng `npm ci` để cài phiên bản thư viện đọc Excel trong lockfile.
- Với `DATA_BACKEND=json`, sao lưu `customs.json`, `submissions.json` và `blacklist.json` nếu đã có trong `DATA_DIR`. Server tạo `blacklist.json` ở lần chạy đầu. Giữ thư mục dữ liệu qua các lần khởi động và chạy một tiến trình server khi dùng JSON.
- Chạy `npm test` để kiểm tra API và dữ liệu. Chạy `npm run test:ui:blacklist` để kiểm tra Blacklist trên Chrome hoặc Edge.

## Nguồn dữ liệu export

Mỗi lần BTC tải `PlayerNameOverwrite.json`, backend chờ các thao tác ghi đang chạy hoàn tất rồi đọc snapshot mới từ Supabase (hoặc file JSON khi chạy offline). File được tạo trong bộ nhớ và trả trực tiếp với `Cache-Control: no-store`; không có file mẫu hoặc mảng dữ liệu export viết cứng.

Team gửi hoặc cập nhật code tên được tự động lưu với trạng thái `approved`, không cần BTC duyệt thủ công, và được đưa vào lần export kế tiếp. API sẽ chặn tải khi PlayerID không hợp lệ, vượt `Number.MAX_SAFE_INTEGER` hoặc thuộc nhiều team. Trang BTC hiển thị thời gian đồng bộ, số team/player, số xung đột và bản xem trước dữ liệu.

Định dạng game chỉ có 15 `TeamID`, vì vậy `export-all` chỉ tạo file khi dữ liệu đã lưu thuộc đúng một custom. Nếu có nhiều custom, BTC phải chọn từng custom để tránh tạo `TeamID` trùng trong cùng file.

Đã bỏ reset lúc 04:00 và chức năng RS hàng loạt. Team/player và custom được giữ đến khi BTC chỉnh sửa hoặc xóa từng team. Không cho phép xóa custom.

## Giao diện và kiểm tra

Giao diện chung nằm trong `public/ui.css` và `public/ui.js`, dùng cho trang chủ, đăng ký, BTC và logo. Trang chủ có tìm kiếm và lọc trạng thái custom; BTC tìm custom và team theo tên hoặc ID; form đội hỗ trợ sao chép mã chỉnh sửa. Animation tôn trọng tùy chọn giảm chuyển động của hệ điều hành.

Chạy `npm test` để kiểm tra xuất dữ liệu, reset và migration. Chạy `npm run test:ui` để kiểm tra desktop/mobile bằng Chrome hoặc Edge; đặt `UI_BROWSER` tới đường dẫn Chromium khi cần. Ảnh kiểm tra được lưu trong thư mục tạm, đường dẫn hiển thị sau khi chạy.

Custom MP được chuyển sang trắng `#FFFFFF` một lần khi nâng cấp (cờ `mpWhiteDefaultV2`). Những lần đổi màu sau đó của BTC được giữ nguyên qua các lần khởi động lại.

Giao diện dùng nền than đen, trắng giấy và điểm nhấn xanh chanh, tham khảo hướng thiết kế Room & Pillar. Hình khối ở trang chủ được dựng bằng canvas, tự dừng khi ra ngoài màn hình hoặc bật giảm chuyển động. Các đoạn giới thiệu và hướng dẫn dài đã được lược bỏ; thông báo lỗi, trạng thái và nhãn thao tác vẫn được giữ.

## Backup bảng logo và link nhận ảnh

Chạy thêm `supabase/logo-boards.sql` trong Supabase SQL Editor. Trong Logo Studio, nhập tên rồi bấm **Lưu backup bảng hiện tại**. Bản lưu giữ danh sách đội, ảnh gốc/ảnh chỉnh sửa, gán logo, custom xuất kèm và màu/ánh sáng viền. Sao chép link để đội chưa có logo gửi ảnh mà không cần đăng nhập BTC. Logo đã gán không thể bị người ngoài thay thế; hai lần gửi đồng thời vào cùng một đội chỉ nhận lần đầu.

Chọn bản lưu và bấm **Mở lại / nhận logo mới** để nạp các ảnh đã nhận vào Studio, rồi tiếp tục chỉnh sửa/xuất. Lưu backup tạo bản mới, không ghi đè bản cũ. Link tự mở khi còn đội dùng cờ Việt Nam mặc định, tự khóa ngay khi đủ logo. Không có nút đóng/mở thủ công. Tên bản lưu bắt buộc nhập và được hiển thị nguyên tên trong danh sách; mở bản cũ không ghi đè tên đang nhập. Người có link xem được tên đội và trạng thái có logo; không được xem ảnh trong backup hoặc dữ liệu quản trị.

Giới hạn mỗi bản: 200 đội, 400 logo, 100 MB; mỗi ảnh PNG đã xử lý tối đa 10 MB. Người gửi có thể chọn PNG/JPG/WebP dưới 10 MB; trình duyệt chuyển thành PNG tối đa 1000 px. Ảnh backup từ Studio được giữ tối đa 1600 px để phục vụ đầu ra 1000 px. Backup tự hết hạn sau 2 giờ kể từ lúc tạo; nhận thêm ảnh không gia hạn. Link dừng hoạt động ngay khi hết hạn; cron Supabase xóa ảnh và bản lưu mỗi phút, kể cả khi web ngủ. Chạy lại `supabase/logo-boards.sql` để cập nhật giới hạn và lịch dọn; dữ liệu custom/team không bị ảnh hưởng.

Mỗi trình duyệt chỉ gửi thành công một logo cho mỗi bản lưu. Backend dùng cookie ký và danh sách mã người gửi trong Supabase để chặn gửi lại, kể cả hai lần gửi đồng thời vào hai đội khác nhau. Không đăng nhập nên người đổi trình duyệt/thiết bị hoặc xóa cookie vẫn có thể được nhận diện là người mới. Chạy lại supabase/logo-boards.sql khi nâng cấp.

Hàm scrim_logo_board có thời gian xử lý riêng 60 giây. Chỉ thao tác gửi logo khóa hàng; đọc danh sách/mở bảng không giữ khóa ghi và không chạy dọn dữ liệu hết hạn. Cron hoặc thao tác cleanup xử lý việc xóa backup hết hạn độc lập. Chạy lại supabase/logo-boards.sql để áp dụng thay đổi database này.

Có thể đặt thêm ADMIN_KEY_2 để dùng mật khẩu quản trị thứ hai. Cả ADMIN_KEY và ADMIN_KEY_2 đều tạo phiên BTC với cùng quyền. Để trống ADMIN_KEY_2 sẽ tắt mật khẩu thứ hai. Trên Render đặt biến này trong Environment; trên máy dùng .env.local, không commit mật khẩu vào Git.
