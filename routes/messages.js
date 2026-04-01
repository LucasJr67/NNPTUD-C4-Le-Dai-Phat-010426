let express = require('express');
let router = express.Router();
let mongoose = require('mongoose');
let messageModel = require('../schemas/messages');
const { CheckLogin } = require('../utils/authHandler');

/**
 * POST /
 * Gửi tin nhắn đến một user khác.
 * Body:
 *   - to: userID của người nhận
 *   - type: "text" | "file"
 *   - text: nội dung tin nhắn (nếu type=text) hoặc đường dẫn file (nếu type=file)
 */
router.post('/', CheckLogin, async function (req, res, next) {
    try {
        let { to, type, text } = req.body;

        if (!to || !type || !text) {
            return res.status(400).send({
                message: "Thiếu thông tin: cần có 'to', 'type', và 'text'"
            });
        }

        if (!['text', 'file'].includes(type)) {
            return res.status(400).send({
                message: "Loại tin nhắn không hợp lệ. Chỉ chấp nhận 'text' hoặc 'file'"
            });
        }

        if (!mongoose.Types.ObjectId.isValid(to)) {
            return res.status(400).send({
                message: "userID người nhận không hợp lệ"
            });
        }

        let newMessage = new messageModel({
            from: req.user._id,
            to: to,
            messageContent: {
                type: type,
                text: text
            }
        });

        await newMessage.save();
        await newMessage.populate('from to', 'username email fullName avatarUrl');

        res.status(201).send(newMessage);
    } catch (error) {
        res.status(500).send({
            message: error.message
        });
    }
});

/**
 * GET /:userID
 * Lấy toàn bộ tin nhắn giữa user hiện tại và userID (hai chiều).
 * Kết quả được sắp xếp theo thời gian tăng dần (cũ nhất trước).
 */
router.get('/:userID', CheckLogin, async function (req, res, next) {
    try {
        let { userID } = req.params;

        if (!mongoose.Types.ObjectId.isValid(userID)) {
            return res.status(400).send({
                message: "userID không hợp lệ"
            });
        }

        let myID = req.user._id;

        let messages = await messageModel.find({
            $or: [
                { from: myID, to: userID },
                { from: userID, to: myID }
            ]
        })
        .populate('from to', 'username email fullName avatarUrl')
        .sort({ createdAt: 1 }); // sắp xếp cũ nhất trước

        res.send(messages);
    } catch (error) {
        res.status(500).send({
            message: error.message
        });
    }
});

/**
 * GET /
 * Lấy tin nhắn cuối cùng của mỗi user mà user hiện tại đã nhắn tin (hai chiều).
 * Mỗi cuộc trò chuyện chỉ trả về 1 tin nhắn mới nhất.
 */
router.get('/', CheckLogin, async function (req, res, next) {
    try {
        let myID = req.user._id;

        let lastMessages = await messageModel.aggregate([
            // Lọc các tin nhắn liên quan đến user hiện tại
            {
                $match: {
                    $or: [
                        { from: new mongoose.Types.ObjectId(myID) },
                        { to: new mongoose.Types.ObjectId(myID) }
                    ]
                }
            },
            // Sắp xếp mới nhất trước để $last lấy đúng tin nhắn cuối
            {
                $sort: { createdAt: -1 }
            },
            // Tạo field "otherUser" là người còn lại trong cuộc trò chuyện
            {
                $addFields: {
                    otherUser: {
                        $cond: [
                            { $eq: ["$from", new mongoose.Types.ObjectId(myID)] },
                            "$to",
                            "$from"
                        ]
                    }
                }
            },
            // Nhóm theo "otherUser", lấy tin nhắn mới nhất (đầu tiên sau sort mới nhất)
            {
                $group: {
                    _id: "$otherUser",
                    lastMessage: { $first: "$$ROOT" }
                }
            },
            // Sắp xếp cuộc trò chuyện theo thời gian tin nhắn cuối (mới nhất trước)
            {
                $sort: { "lastMessage.createdAt": -1 }
            },
            // Lookup thông tin người dùng còn lại
            {
                $lookup: {
                    from: "users",
                    localField: "_id",
                    foreignField: "_id",
                    as: "otherUserInfo"
                }
            },
            {
                $unwind: {
                    path: "$otherUserInfo",
                    preserveNullAndEmptyArrays: true
                }
            },
            // Lookup thông tin người gửi trong tin nhắn
            {
                $lookup: {
                    from: "users",
                    localField: "lastMessage.from",
                    foreignField: "_id",
                    as: "lastMessage.fromInfo"
                }
            },
            {
                $unwind: {
                    path: "$lastMessage.fromInfo",
                    preserveNullAndEmptyArrays: true
                }
            },
            // Chỉ trả về các field cần thiết
            {
                $project: {
                    _id: 0,
                    otherUser: {
                        _id: "$otherUserInfo._id",
                        username: "$otherUserInfo.username",
                        email: "$otherUserInfo.email",
                        fullName: "$otherUserInfo.fullName",
                        avatarUrl: "$otherUserInfo.avatarUrl"
                    },
                    lastMessage: {
                        _id: "$lastMessage._id",
                        messageContent: "$lastMessage.messageContent",
                        createdAt: "$lastMessage.createdAt",
                        from: {
                            _id: "$lastMessage.fromInfo._id",
                            username: "$lastMessage.fromInfo.username"
                        }
                    }
                }
            }
        ]);

        res.send(lastMessages);
    } catch (error) {
        res.status(500).send({
            message: error.message
        });
    }
});

module.exports = router;
